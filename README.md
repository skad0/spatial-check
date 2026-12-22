# spatial-check & Stateflow

[![CI](https://github.com/skad0/spatial-check/actions/workflows/ci.yml/badge.svg)](https://github.com/skad0/spatial-check/actions/workflows/ci.yml)

**Geometry-first visual verification + declarative `.ui` state-based UI testing for Web, Electron, Android, iOS, Desktop, and Rust.**

> **Quick Links:**
> [Chains](#how-the-pieces-chain-together) ·
> [Packages](#pick-what-you-need-use-separately-or-together) ·
> [Output Formats](#output--report-formats) ·
> [CLI & API](#cli-flags--api-reference) ·
> [Quick Start](#quick-start) ·
> [`.ui` Spec](docs/SPEC_LANGUAGE.md) ·
> [1-Prompt Agent Setup](docs/AGENT_SETUP_PROMPT.md) ·
> [Examples](examples/README.md) ·
> [Schema](INTERFACE.md) ·
> [Architecture](DESIGN_SPEC.md) ·
> [Releasing](RELEASING.md)

Instead of brittle pixel diffs or slow screenshot-LLM loops, **`@spatial-check/core`** audits live rendered bounding boxes in `< 1 ms` with compact reports (~300 tokens). **`@spatial-check/stateflow`** layers a declarative `.ui` state-machine DSL on top to explore multi-state UIs across platforms.

---

## How the Pieces Chain Together

```mermaid
flowchart LR
  Spec[".ui Spec + hooks.mjs"] --> SF["@spatial-check/stateflow<br/>parse · plan · dual oracle"]
  SF --> DRV["@spatial-check/driver-*<br/>web · android · ios · desktop"]
  DRV --> CORE["@spatial-check/core<br/>JS · Rust · WASM oracle"]
  URL["Playwright / URL / Custom Tree"] --> CORE
  CORE --> OUT["Terminal · --json · --compact/MCP<br/>--html · --junit · --sarif · Mermaid · Replay"]
```

1. **Direct Layout Audit:** `Playwright or Live URL` → [`@spatial-check/core`](packages/spatial-check/README.md) → Terminal / `--json` / `--compact` / MCP
2. **Declarative State Testing:** [`.ui` Spec](docs/SPEC_LANGUAGE.md) → [`@spatial-check/stateflow`](packages/stateflow/README.md) → `driver-web|android|ios|desktop` → `@spatial-check/core` → Coverage + Layout/Semantic Report + Failure PNGs + Recording
3. **Offline CI Replay (`< 200 ms`, no browser):** `journey.json + blobs/<sha256>.json` → `spatial-check replay` / `stateflow replay` / Rust `spatial-check-core replay`
4. **Native / Custom Tree Audit (no `.ui` spec):** `Android XML / iOS WDA / macOS AX / Windows UIA / Custom Canvas` → Driver Mapper *(or [examples/origami-adapter.mjs](examples/origami-adapter.mjs))* → `@spatial-check/core` or Rust/WASM `audit()` / `diff()`

---

## Pick What You Need (Use Separately or Together)

| Goal | Install | Standalone? | Guide |
|---|---|---|---|
| **Playwright matchers, URL CLI, CI replay, or custom snapshot audits** | `@spatial-check/core` *(+ optional `playwright`)* | Yes | [Core README](packages/spatial-check/README.md) |
| **`.ui` spec validation, Mermaid graphs, test planning & offline replay** | `@spatial-check/stateflow` | Yes | [Stateflow README](packages/stateflow/README.md) · [Spec Ref](docs/SPEC_LANGUAGE.md) |
| **Run `.ui` specs on Web, Electron, or Tauri** | `@spatial-check/stateflow` + `@spatial-check/driver-web` + `playwright` | Reuses Playwright `page` | [Web Driver](packages/drivers/driver-web/README.md) |
| **Run `.ui` specs or audit raw XML on Android** | `@spatial-check/driver-android` *(+ `stateflow` or `core`)* | Mapper works standalone | [Android Driver](packages/drivers/driver-android/README.md) |
| **Run `.ui` specs or audit WDA/UIKit trees on iOS** | `@spatial-check/driver-ios` *(+ `stateflow` or `core`)* | Mapper works standalone | [iOS Driver](packages/drivers/driver-ios/README.md) |
| **Run `.ui` specs or audit macOS AX / Windows UIA** | `@spatial-check/driver-desktop` *(+ `stateflow` or `core`)* | Mappers work standalone | [Desktop Driver](packages/drivers/driver-desktop/README.md) |
| **Rust library & `spatial-check-core` native CLI** | `cargo add spatial-check` / `cargo install spatial-check` | Yes | [Schema](INTERFACE.md) |

---

## Rules Checked

- **Single-state `audit()`:** `HORIZONTAL_OVERFLOW` · `UNINTENDED_OVERLAP` *(leaves & sibling containers)* · `CONTAINER_CLIP` · `POPOVER_CLIP` · `GRID_ROW_CRUSH` · `PEER_ASYMMETRY` · `TARGET_TOO_SMALL` *(opt-in)* · `FORBIDDEN_TEXT` *(opt-in)*
- **Before/after `diff()`** *(with Intentional vs. Coincidental Alignment Filter)*: `OVERLAP` · `GAP_COLLAPSE` · `ALIGNMENT_DRIFT` · `CONTAINER_CLIP` · `GRID_ROW_CRUSH` · `PEER_ASYMMETRY` · `BREAKPOINT_OVERFLOW`

---

## Output & Report Formats

| Format | Trigger | Use Case | Reference |
|---|---|---|---|
| **Terminal Table / Summary** | Default CLI | Local dev & CI logs | [format.mjs](packages/spatial-check/src/format.mjs) · [runner.mjs](packages/stateflow/src/runner.mjs) |
| **Full JSON** | `--json` / API | Programmatic CI gates | [INTERFACE.md §3](INTERFACE.md#3-return-shape) |
| **Compact Agent JSON (~300 tok)** | `--compact` / MCP | AI coding agents | [MCP Config](#mcp-servers-stdio-json-rpc-20) |
| **Self-Contained HTML Report** | `--html <out.html>` | Visual wireframes, bounding-box overlays, screenshots & state timeline | [html.mjs](packages/spatial-check/src/html.mjs) · [stateflow/html.mjs](packages/stateflow/src/html.mjs) |
| **JUnit XML** | `--junit <out.xml>` | Native CI pass/fail/skip summaries (GitHub, GitLab, Jenkins, CircleCI, Buildkite) | [junit.mjs](packages/spatial-check/src/junit.mjs) · [stateflow/junit.mjs](packages/stateflow/src/junit.mjs) |
| **GitHub SARIF 2.1.0** | `--sarif <out.sarif>` | GitHub Code Scanning & inline `.ui` PR annotations (`upload-sarif`) | [sarif.mjs](packages/spatial-check/src/sarif.mjs) · [stateflow/sarif.mjs](packages/stateflow/src/sarif.mjs) |
| **Mermaid & Graph IR** | `stateflow graph --mermaid \| --ir \| --plan` | PR diagrams & plans | [docs/SPEC_LANGUAGE.md](docs/SPEC_LANGUAGE.md) |
| **Failure-Only PNGs** | Auto on failure, `capture screenshot`, or `--screenshots` | Fast visual triage | [DESIGN_SPEC.md](DESIGN_SPEC.md) |
| **SHA-256 Recording Bundle** | `--record <dir>` / `replay <dir>` | No-browser CI replay | [INTERFACE.md §4](INTERFACE.md#4-canonical-defaults--unified-recording-format-v1) |

```json
// spatial-check --compact
{"ok":false,"mode":"audit","ms":0.24,"vps":["desktop-1280","mobile-390"],"total":1,"findings":[{"k":"HORIZONTAL_OVERFLOW","vp":"mobile-390","id":"[data-testid=\"hero-card\"]","m":{"overflowRightPx":58,"viewportWidthPx":390}}]}

// stateflow run --compact
{"ok":false,"app":"ActionMenuJourney","strategy":"smart","platform":"web","tier":"tier2-full-layout","ms":412,"cov":{"s":"3/3","t":"3/3"},"total":1,"unique":1,"failures":[{"state":"BrokenMenu","via":"click|tap \"Open broken menu\"","k":"POPOVER_CLIP","vp":"desktop-1280","id":"[data-testid=\"action-menu\"]","m":{"clippedBottomPx":44}}]}
```

```yaml
# GitHub Actions: upload SARIF 2.1.0 annotations alongside HTML & JUnit artifacts
- run: npx stateflow run tests/ui/app.ui --html report.html --junit junit.xml --sarif results.sarif
- uses: github/codeql-action/upload-sarif@v3
  if: always()
  with:
    sarif_file: results.sarif
```

### Visual HTML Reports (`--html`)

| `spatial-check audit --html` (SVG Wireframe & Overflow Overlay) | `stateflow run --html` (Coverage, Timeline & Failure PNG) |
|---|---|
| ![spatial-check HTML visual report showing SVG bounding-box wireframe and horizontal overflow overlay](docs/images/spatial-check-html-report.png) | ![Stateflow HTML visual report showing state coverage, timeline, POPOVER_CLIP findings, and embedded failure screenshot](docs/images/stateflow-html-report.png) |

---

## CLI Flags & API Reference

### `npx spatial-check` (`@spatial-check/core`)

| Command | Flags |
|---|---|
| `audit <url>` | `--viewports 1280,768,390` `--height 900` `--wait-for <sel>` `--ignore <sel>` *(repeatable)* `--min-target 24` `--forbidden <regex>` *(repeatable)* `--fail-on <kinds>` `--json \| --compact` `--html <file>` `--junit <file>` `--sarif <file>` |
| `capture <url>` | `--out <file.json>` `--viewports` `--height` `--wait-for` `--ignore` |
| `record <url> --out <dir>` | `--name <name>` `--viewports` `--height` `--wait-for` `--ignore` `--json` |
| `diff <before.json> <after.json>` | `--fail-on <kinds>` `--json \| --compact` `--html <file>` `--junit <file>` `--sarif <file>` |
| `replay <dir>` | `--json \| --compact` `--html <file>` `--junit <file>` `--sarif <file>` |
| `mcp` | Stdio JSON-RPC 2.0 (`spatial_audit`, `spatial_diff`) |

Exit codes for both CLIs: `0` pass, `1` findings or failures, `2` usage error. Unknown flags, unknown `--fail-on` kinds and malformed values are usage errors.

### `npx stateflow` (`@spatial-check/stateflow`)

| Command | Flags |
|---|---|
| `run <spec.ui>` | `--strategy smart\|all-paths\|explicit\|fuzz` `--flow <name>` `--fuzz <N>` `--seed <S>` `--expand-aliases` `--base-url <url>` `--cdp <url>` `--hooks <file.mjs>` `--action-timeout <ms>` `--assert-timeout <ms>` `--screenshots` `--screenshot-dir <dir>` `--record <dir>` `--json \| --compact` `--html <file>` `--junit <file>` `--sarif <file>` |
| `graph <spec.ui>` | `--mermaid \| --ir \| --plan` `--strategy <name>` `--expand-aliases` |
| `validate <spec.ui>` | `--json` |
| `replay <dir>` | `--json \| --compact` `--html <file>` `--junit <file>` `--sarif <file>` |
| `mcp` | Stdio JSON-RPC 2.0 (`stateflow_validate`, `stateflow_graph`, `stateflow_run`) |

### Programmatic APIs

| Package / Import | Key Exports |
|---|---|
| `@spatial-check/core` | `audit(snaps, opts)`, `diff(before, after, opts)`, `saveRecording(dir, bundle)`, `replayRecording(dir, opts)`, `formatReport`, `formatCompactForAgent`, `formatHtmlReport`, `formatJunitXml`, `formatSarif`, `captureDomSnapshot`, `loadWasmEngine` |
| `@spatial-check/core/playwright` | `capture(page, opts)`, `auditPage(page, opts)`, `runJourney(page, opts)`, `spatialMatchers`, `launchChromium` |
| `@spatial-check/core/wasm` | `loadWasmEngine({ wasmPath?, fallbackToJs? })` |
| `@spatial-check/stateflow` | `parseStateflow`, `parseStateflowFile`, `validateStateGraph`, `exportMermaid`, `planExecution` (`planSmart`, `planAllPaths`, `planExplicit`, `planFuzz`, `shrinkTrace`), `runStateflow`, `formatStateflowReport`, `formatStateflowCompact`, `formatStateflowHtmlReport`, `formatStateflowJunitXml`, `formatStateflowSarif` |
| `@spatial-check/driver-web` | `createWebDriver({ page?, cdpUrl?, height?, isolate?, actionTimeoutMs?, rootSelector?, ignoreSelectors? })`, `captureSemanticTree` |
| `@spatial-check/driver-android` | `createAndroidDriver({ packageName, serial?, tier2HookUrl?, fetchHook? })`, `androidXmlToSpatial` |
| `@spatial-check/driver-ios` | `createIosDriver({ bundleId, wdaUrl?, udid?, swiftHookUrl? })`, `iosTreeToSpatial` |
| `@spatial-check/driver-desktop` | `createDesktopDriver({ platform, appName, bridgeBin \| execBridge })`, `macosAxToSpatial`, `windowsUiaToSpatial` |
| `spatial-check` *(Rust crate)* | `audit`, `diff`, `save_recording`, `replay_recording` + CLI `spatial-check-core <audit\|diff\|replay <dir>>` |

---

## Quick Start

### 1. Playwright & Direct Layout Audits (`@spatial-check/core`)
```sh
npm install -D @spatial-check/core playwright && npx playwright install chromium
```
```ts
import { test, expect } from '@playwright/test';
import { spatialMatchers, capture, diff } from '@spatial-check/core/playwright';

expect.extend(spatialMatchers);

test('checkout layout passes across viewports', async ({ page }) => {
  await page.goto('http://localhost:3000/checkout');
  await expect(page).toPassSpatialAudit({ viewports: [1280, 768, 390], minTargetPx: 24 });
  const before = await capture(page, { viewports: [1280, 390] });
  await page.getByRole('button', { name: 'Filters' }).click();
  expect(diff(before, await capture(page, { viewports: [1280, 390] }))).toHaveNoSpatialRegressions();
});
```
```js
// Pure JS or bundled Rust->WASM (zero deps, works on any SpatialSnapshot[])
import { loadWasmEngine } from '@spatial-check/core/wasm';
const report = (await loadWasmEngine()).audit(snapshots, { minTargetPx: 24 });
```

### 2. Declarative `.ui` Stateflow (`@spatial-check/stateflow` + Driver)
```sh
npm install -D @spatial-check/stateflow @spatial-check/driver-web playwright
```
```text
app Dashboard @ 1280, 768, 390
base "http://127.0.0.1:3000"
always: layout: strict, tap >= 24px

state Overview (open "/dashboard.html"):
  see heading "Workspace Dashboard", button "Export CSV"
  -> click|tap "Export CSV" => ExportModal

state ExportModal:
  see dialog "Export report", button "Download"
  keep: alignment, gaps
  capture screenshot
  -> press Escape | click|tap "Cancel" => Overview
```
```sh
npx stateflow validate tests/ui/dashboard.ui
npx stateflow run tests/ui/dashboard.ui --base-url http://127.0.0.1:3000 --record ./rec --compact
npx stateflow replay ./rec
```

### 3. Rust (`crates.io`)
```rust
use spatial_check::{audit, AuditOptions};
let report = audit(&snapshots, &AuditOptions::default());
assert!(report.ok, "{:?}", report.findings);
```

### MCP Servers (Stdio JSON-RPC 2.0)
```json
{
  "mcpServers": {
    "stateflow": { "command": "npx", "args": ["-y", "@spatial-check/stateflow", "mcp"] },
    "spatial-check": { "command": "npx", "args": ["-y", "@spatial-check/core", "mcp"] }
  }
}
```
Want an AI agent to set everything up in one prompt? Copy [docs/AGENT_SETUP_PROMPT.md](docs/AGENT_SETUP_PROMPT.md).

---

## Documentation Map

| Doc | Contents |
|---|---|
| [docs/SPEC_LANGUAGE.md](docs/SPEC_LANGUAGE.md) | `.ui` DSL syntax, verbs, multi-trigger aliases (`click\|tap`, `\|`), rules & CLI/MCP |
| [docs/AGENT_SETUP_PROMPT.md](docs/AGENT_SETUP_PROMPT.md) | 1-prompt AI agent setup guide (Web, Electron, Android, iOS, Desktop) |
| [examples/react-app/README.md](examples/react-app/README.md) | Complete React 19 + Vite multi-step E2E reference setup (12 states, 25 transitions) + **What It Can & Cannot Test** guide |
| [examples/README.md](examples/README.md) | HTML bug scenes, multi-state `.ui` specs, hooks, Appium & custom canvas adapters |
| [INTERFACE.md](INTERFACE.md) | `SpatialSnapshot`, `Finding`, shared thresholds & v1 SHA-256 recording schema |
| [DESIGN_SPEC.md](DESIGN_SPEC.md) | Layered architecture, capability tiers (`tier1-bounds` vs `tier2-full-layout`) & `AppDriver` |
| [CHANGELOG.md](CHANGELOG.md) & [RELEASING.md](RELEASING.md) | Keep a Changelog 1.1.0 & 1-click npm / crates.io releases |
| [AGENTS.md](AGENTS.md) & [WORKFLOW.md](WORKFLOW.md) | Autonomous GitHub Issues/Milestones workflow & decision registry |

## Local Development

```sh
npm install && npm test   # unit + WASM + parity + driver suites
npm run test:e2e          # live headless-Chromium E2E
npm run build:wasm        # rebuild packages/spatial-check/wasm/spatial_check.wasm
npm run test:rust         # Rust core tests
```

MIT License — see [LICENSE](LICENSE).
