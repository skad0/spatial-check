# Architecture

How the pieces fit together and why. For contributors; users should start with the [README](README.md).

```mermaid
flowchart LR
  Spec[".ui spec"] --> Parser --> Planner --> Runner
  Runner <--> Driver["Driver<br/>web · android · ios · desktop"]
  Driver --> Snapshots
  Page["Playwright page or URL"] --> Probe["DOM probe"] --> Snapshots
  Snapshots --> Engine["Engine<br/>audit() · diff()"] --> Reports
  Runner --> Reports
```

Everything meets at the **snapshot**: a list of elements with their boxes and a few layout properties, defined in [INTERFACE.md](INTERFACE.md). Whatever produces one can use the engine, and the engine knows nothing about browsers.

| Part | Where | Does |
|---|---|---|
| Probe | `packages/spatial-check/src/probe.mjs` | Runs in the page and measures it. Decides what is visible and marks deliberate clipping and overlap |
| Engine | `audit.mjs`, `diff.mjs`, `match.mjs` | Pure functions from snapshots to findings |
| Rust engine | `crates/spatial-check` | The same, compiled natively and to WASM |
| Parser | `packages/stateflow/src/parser.mjs` | `.ui` text to a JSON graph, with validation |
| Planner | `planner.mjs` | Graph to runs |
| Runner | `runner.mjs` | Drives the app through each run and checks every state |
| Drivers | `packages/drivers/*` | Perform actions and observe one platform |
| Reporters | `html.mjs`, `junit.mjs`, `sarif.mjs`, `format.mjs` | Results to files |

## Decisions behind it

The [decision registry](docs/decisions/DECISIONS.md) has the full list.

**Measure, don't compare pictures.** A rule can say what is wrong and by how many pixels, and needs no baseline. The same layout always gives the same answer.

**JavaScript is the reference engine (`D-008`).** Rust ports it function by function. `engine-parity.test.mjs` runs both on random layouts and requires identical reports, so any change to a rule lands in both. The JS engine is used by default because snapshots start out as JS objects.

**A driver says what it can see (`D-001`).** `tier2-full-layout` drivers know about clipping and scrolling. `tier1-bounds` drivers know only boxes. A rule a driver cannot evaluate is reported as skipped, never as passed.

**One pass per viewport (`D-005`).** The whole plan runs at one width before the next. Resizing halfway through closes menus and leaves phone-only controls untested.

**Failures are results (`D-005`).** A button that cannot be clicked is a failed step with a screenshot, not an exception. The `smart` planner then routes around it to test the rest. Coverage counts only what was reached at every width.

**Prefer silence to noise.** A check that cries wolf gets turned off. Patterns that are usually intended, such as ellipsis or sticky headers, are not reported, and each exemption is tested next to the real defect it resembles.

## The planner

`smart` walks the graph greedily: take an untested transition from the current state if there is one, otherwise go to the nearest state that has one. It restarts only when no untested transition can be reached.

`fuzz` walks at random from a seed. When a walk fails, it is shortened by binary search for the shortest failing prefix, then by removing loops that are not needed to reproduce the failure.

## Tests

| Command | Covers |
|---|---|
| `npm test` | Engine, parser, planner, runner with fake drivers, reporters, engine parity, native mappers from fixtures, documentation |
| `npm run test:e2e` | Probe, semantics and runner in Chromium |
| `npm --workspace examples/react-app test` | The published workflow, end to end |
| `cargo test` | Rust engine and recordings |

`node scripts/benchmark.mjs` audits a list of public sites, where most findings are false alarms. Run it with `--save` before changing a rule and with `--compare` after, and review what is new.

The native drivers are tested with recorded trees only. No device or simulator runs in CI.
