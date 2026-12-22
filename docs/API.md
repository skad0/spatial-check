# API

All packages are ES modules for Node 20 or later. `@spatial-check/core` and `@spatial-check/stateflow` include TypeScript types.

- [Auditing pages with Playwright](#auditing-pages-with-playwright)
- [The engine](#the-engine)
- [Recordings](#recordings)
- [Reports](#reports)
- [Stateflow](#stateflow)
- [Writing a driver](#writing-a-driver)
- [Rust and WASM](#rust-and-wasm)

## Auditing pages with Playwright

```ts
import { auditPage, capture, runJourney, spatialMatchers } from '@spatial-check/core/playwright';
```

**`auditPage(page, options)`** captures and audits a page. Returns a [report](#the-engine).

**`capture(page, options)`** returns one snapshot per viewport and puts the page back to its original size. A viewport the page already has is captured without resizing. Before measuring, it waits for fonts and for animations that end, up to 2 seconds.

| Option | Default | |
|---|---|---|
| `viewports` | `[1280, 390]` | Widths, or `{ id, width, height }` |
| `height` | `900` | For viewports given as widths |
| `ignoreSelectors` | | Elements to skip, with their contents |
| `rootSelector` | whole page | Measure only this subtree |
| `idAttributes` | `['data-testid', 'id']` | Attributes that [name an element](#naming-elements), most preferred first |
| `beforeCapture` | | `async (page, { id, width, height })`, called at each viewport after the resize and before measuring |

Use `beforeCapture` to prepare the page at each width, or to read more from the same layout:

```js
await capture(page, {
  viewports: [1280, 390],
  async beforeCapture(page, viewport) {
    if (viewport.width < 640) await page.getByRole('button', { name: 'Close banner' }).click();
  },
});
```

`auditPage` also takes the [audit options](#the-engine).

**`runJourney(page, { steps, ...options })`** audits a sequence of steps. Each step has a `name`, an optional `act(page)`, and `diffFromPrev: true` to compare with the step before. It takes the capture options too.

**`spatialMatchers`** for `expect.extend()`:

| Matcher | Expects |
|---|---|
| `toPassSpatialAudit(options)` | A page, snapshots or a report without errors |
| `toHaveNoSpatialRegressions()` | A `diff()` report without errors |
| `toPassAllSteps()` | A `runJourney()` result without errors |

```ts
const before = await capture(page);
await page.getByRole('button', { name: 'Filters' }).click();
expect(diff(before, await capture(page))).toHaveNoSpatialRegressions();
```

Also exported: `launchChromium` and `loadPlaywright`, which find an installed Playwright, and `settleLayout(page)`, the wait described above.

### Naming elements

Findings name an element by the first of `idAttributes` it has, or else by its path from the nearest named ancestor. If your component library puts the same `data-testid` on every button, prefer the `id`, or any attribute that appears in your source:

```js
await auditPage(page, { idAttributes: ['id', 'data-component-id', 'data-testid'] });
```

An element with one of these attributes is always measured on its own, even inside a heading or a link. `diff()` matches elements by these names, so capture both sides with the same list, and avoid generated ids that change between loads.

## The engine

```js
import { audit, diff } from '@spatial-check/core';

const report = audit(snapshots, { minTargetPx: 24, forbiddenText: [/undefined/] });
if (!report.ok) console.log(report.findings);
```

**`audit(snapshots, options)`** and **`diff(before, after, options)`** are pure functions with no dependencies. They work on geometry from any source, as long as it follows the [snapshot format](../INTERFACE.md#snapshot).

Both take `rules`, `ignoreSelectors`, `ignoreIds` and the thresholds listed in [Rules](RULES.md); `DEFAULT_AUDIT_OPTIONS` and `DEFAULT_DIFF_OPTIONS` hold the defaults. `rules` also sets the [severity](RULES.md#severity) of each rule, and an unknown one throws. `audit` also takes `minTargetPx` and `forbiddenText`.

A report looks like this:

```js
{
  ok: false,
  mode: 'audit',
  durationMs: 0.3,
  viewportsChecked: ['desktop-1280', 'mobile-390'],
  findings: [{
    kind: 'HORIZONTAL_OVERFLOW',
    severity: 'error',
    viewportId: 'mobile-390',
    nodeId: '[data-testid="hero"]',
    message: '… exceeds viewport (390px) by 144px',
    metrics: { overflowRightPx: 144, viewportWidthPx: 390 },
  }],
}
```

`captureDomSnapshot` is the function that runs in the page. Pass it to `page.evaluate()` if you drive a browser with something other than Playwright.

## Recordings

```js
import { saveRecording, replayRecording } from '@spatial-check/core';

saveRecording('./rec', { name: 'checkout', steps: [{ name: 'cart', snapshots }] });
const result = replayRecording('./rec');
```

`record` and `replay` are the same functions under shorter names. [Data formats](../INTERFACE.md#recording) describes the files.

## Reports

| Core | Stateflow | Returns |
|---|---|---|
| `formatReport` | `formatStateflowReport` | Terminal text |
| `formatCompactForAgent` | `formatStateflowCompact` | One line of JSON |
| `formatHtmlReport` | `formatStateflowHtmlReport` | A self-contained page |
| `formatJunitXml` | `formatStateflowJunitXml` | JUnit XML |
| `formatSarif` | `formatStateflowSarif` | SARIF 2.1.0 |

The core functions also accept a replay result; `formatReplayFailures` returns only its failing steps. `SPATIAL_SARIF_RULES` and `STATEFLOW_SEMANTIC_SARIF_RULES` list the SARIF rule definitions.

## Stateflow

```js
import { parseStateflowFile, runStateflow } from '@spatial-check/stateflow';
import { createWebDriver } from '@spatial-check/driver-web';

const spec = parseStateflowFile('app.ui');
const result = await runStateflow(spec, createWebDriver(), {
  hooks: { async signIn({ role }, { driver }) { /* driver.page is the Playwright page */ } },
});
```

**`parseStateflow(source)`** and **`parseStateflowFile(path)`** return the parsed spec. A syntax error throws `StateflowSyntaxError` with a `line`. Mistakes across lines, such as a missing state, are in `spec.validation`; `validateStateGraph` recomputes it.

**`runStateflow(spec, driver, options)`**

| Option | Default | |
|---|---|---|
| `strategy` | `'smart'` | `'smart'`, `'all-paths'`, `'explicit'` or `'fuzz'` ([explained](CLI.md#stateflow)) |
| `flowName` | all flows | With `'explicit'` |
| `steps`, `seed` | `25`, `42` | With `'fuzz'` |
| `shrink` | `true` | Reduce a failing random walk |
| `maxDepth`, `maxPaths` | `12`, `200` | With `'all-paths'` |
| `viewports` | from the spec | Widths to run at |
| `hooks` | `{}` | Functions for `do name()`. Called with the arguments and `{ driver, ir, run, … }` |
| `assertTimeoutMs` | `3000` | How long `see` may take to become true |
| `stopOnFirstFailure` | `false` | End a run at its first failure |
| `screenshots` | `false` | Take one in every state, not only on failure |
| `screenshotDir`, `recordDir` | | Where to save screenshots and a recording |

The result has `ok`, `stats` (states and transitions reached at every viewport), `runs[].steps[]`, and `shrunkRepro` after a failed random walk.

A failed action does not throw. Its step has an `actionError`, that run ends, and `smart` plans new runs for whatever it left untested.

**Other exports**

| | |
|---|---|
| `exportMermaid(spec)` | The state diagram |
| `planExecution(spec, options)` | The runs a strategy produces. `planSmart`, `planAllPaths`, `planExplicit` and `planFuzz` are the individual planners, and `shrinkTrace` reduces a failing run |
| `evaluateSemanticAssertions(assertions, nodes)` | The `see` check on its own |
| `runStateflowCli`, `parseStateflowFlags` | The command line, for embedding |
| `STATEFLOW_MCP_TOOLS`, `createStateflowMcpHandler`, `startStateflowMcpServer` | The MCP server |

## Writing a driver

A driver connects Stateflow to a platform:

```js
const driver = {
  capabilities: {
    platform: 'web',
    supportsViewportResize: true,
    supportsHover: true,
    supportsTouchTap: true,
    geometryTier: 'tier2-full-layout',
  },
  async start() {},
  async stop() {},
  async reset(url) {},                 // back to a clean start, at `url` if given
  async setViewport(width) {},         // optional: run the whole plan at each width
  async perform(step) {},              // { verb, target, value, key, … }; throw if impossible
  async observeSemantics() {},         // [{ id, parentId, role, name, text }]
  async observeGeometry(viewports) {}, // snapshots
  async screenshot(path) {},           // returns the path
};
```

Set `geometryTier` to `'tier1-bounds'` if you only have bounding boxes. Rules that need more are then reported as skipped, never as passed. `parentId` in the semantic nodes lets `menu ["Edit"]` check that the item is inside the menu.

`validateDriverCapabilities`, `filterRulesByCapabilities`, `resolveVerbForDriver`, `TIER1_AUDIT_RULES` and `TIER2_AUDIT_RULES` are the helpers the runner uses. [examples/appium-adapter.mjs](../examples/appium-adapter.mjs) is a complete driver.

## Rust and WASM

```rust
use spatial_check::{audit, AuditOptions};

let report = audit(&snapshots, &AuditOptions::default());
assert!(report.ok, "{:?}", report.findings);
```

The crate also has `diff`, `save_recording`, `replay_recording` and `validate_forbidden_text`, and a binary, `spatial-check-core`, that reads JSON on stdin.

`@spatial-check/core` ships the same code as WASM:

```js
import { loadWasmEngine } from '@spatial-check/core/wasm';

const engine = await loadWasmEngine();
engine.audit(snapshots, options);
```

Both engines return identical reports; a randomized test compares them. The JS engine is the default everywhere and is faster on ordinary pages, because calling WASM means converting the snapshots to JSON and back. WASM throws on `forbiddenText` patterns with lookaround or backreferences, which Rust's regex engine does not support.
