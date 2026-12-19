# spatial-check & Stateflow

**Geometry-first visual verification + declarative `.ui` state-based UI testing for Web, Electron, Android, iOS, Desktop, and Rust.**

Pixel screenshot diffs (`toHaveScreenshot`) break on font anti-aliasing and dynamic data; vision-LLM loops are slow and costly. **spatial-check** instead inspects live rendered bounding boxes and layout metrics in **`< 1 ms`**, catching real visual bugs deterministically with compact reports (~300 tokens for AI agents). **Stateflow** layers a readable `.ui` state-machine DSL on top to auto-explore UI states and transitions across platforms.

---

## Pick What You Need (Use Separately or Together)

Every package works cleanly on its own or combined into a full cross-platform stack:

| Goal | Install | Works Standalone? |
|---|---|---|
| **Audit existing Playwright tests, live URLs, CI recordings, or custom UI trees** | `@spatial-check/core` *(+ optional `playwright`)* | **Yes** — zero Stateflow required |
| **Declarative `.ui` specs, Mermaid graphs, test planning & offline replay** | `@spatial-check/stateflow` | **Yes** — add a driver to run against live apps |
| **Run `.ui` specs on Web, Electron, or Tauri** | `@spatial-check/stateflow` + `@spatial-check/driver-web` + `playwright` | Also plugs into an existing Playwright `page` |
| **Run `.ui` specs (or audit raw XML) on Android** | `@spatial-check/driver-android` *(+ `stateflow` or `core`)* | Mapper works standalone with `core` |
| **Run `.ui` specs (or audit WDA/UIKit trees) on iOS** | `@spatial-check/driver-ios` *(+ `stateflow` or `core`)* | Mapper works standalone with `core` |
| **Run `.ui` specs (or audit macOS AX / Windows UIA)** | `@spatial-check/driver-desktop` *(+ `stateflow` or `core`)* | Mappers work standalone with `core` |
| **Pure Rust library / native CLI (`spatial-check-core`)** | `cargo add spatial-check` / `cargo install spatial-check` | **Yes** — same rules & SHA-256 recordings as JS/WASM |

---

## What Layout Bugs It Catches

- **Single-state `audit()` (no baseline needed):**
  `HORIZONTAL_OVERFLOW` · `UNINTENDED_OVERLAP` *(leaves & sibling containers)* · `CONTAINER_CLIP` *(overflow-hidden text/child truncation)* · `POPOVER_CLIP` *(dropdowns/menus clipped by ancestor or viewport)* · `GRID_ROW_CRUSH` · `PEER_ASYMMETRY` · `TARGET_TOO_SMALL` *(opt-in tap target size)* · `FORBIDDEN_TEXT` *(opt-in regex for leaked IDs / `{{tokens}}`)*
- **Before/after `diff()` (with Intentional vs. Coincidental Alignment Filter):**
  `OVERLAP` · `GAP_COLLAPSE` · `ALIGNMENT_DRIFT` · `CONTAINER_CLIP` · `GRID_ROW_CRUSH` · `PEER_ASYMMETRY` · `BREAKPOINT_OVERFLOW`

Compact output for CI & AI agents (`--compact`):
```json
{"ok":false,"mode":"audit","ms":0.24,"vp":["desktop-1280","mobile-390"],"n":1,"findings":[{"k":"HORIZONTAL_OVERFLOW","vp":"mobile-390","id":"[data-testid=\"hero-card\"]","msg":"right edge 448px exceeds viewport 390px"}]}
```

---

## Quick Start

### Path A — Direct Layout Audits with `@spatial-check/core` (Standalone)

```sh
npm install -D @spatial-check/core playwright
npx playwright install chromium
```

**1. In Playwright tests:**
```ts
import { test, expect } from '@playwright/test';
import { spatialMatchers, capture, diff } from '@spatial-check/core/playwright';

expect.extend(spatialMatchers);

test('checkout layout is clean across breakpoints', async ({ page }) => {
  await page.goto('http://localhost:3000/checkout');
  await expect(page).toPassSpatialAudit({ viewports: [1280, 768, 390], minTargetPx: 24 });
});

test('opening filter drawer does not break sibling alignment', async ({ page }) => {
  await page.goto('http://localhost:3000/checkout');
  const before = await capture(page, { viewports: [1280, 390] });
  await page.getByRole('button', { name: 'Filters' }).click();
  const after = await capture(page, { viewports: [1280, 390] });
  expect(diff(before, after)).toHaveNoSpatialRegressions();
});
```

**2. From the CLI (zero test code):**
```sh
npx spatial-check audit http://localhost:3000 --viewports 1280,768,390 --compact
npx spatial-check capture http://localhost:3000 --out before.json
npx spatial-check diff before.json after.json
npx spatial-check record http://localhost:3000 --out ./rec   # SHA-256 content-addressed bundle
npx spatial-check replay ./rec                               # offline CI check (<200ms, no browser)
```

**3. Pure JS or bundled Rust→WASM (zero runtime deps, works on any custom UI snapshot):**
```js
import { audit, diff } from '@spatial-check/core';
import { loadWasmEngine } from '@spatial-check/core/wasm';

const engine = await loadWasmEngine(); // loads bundled spatial_check.wasm, auto-falls back to JS
const report = engine.audit(snapshots, { minTargetPx: 24 });
```

---

### Path B — Declarative `.ui` Stateflow Testing (`@spatial-check/stateflow` + Driver)

```sh
npm install -D @spatial-check/stateflow @spatial-check/driver-web playwright
npx playwright install chromium
```

Write `tests/ui/dashboard.ui` (full grammar in [docs/SPEC_LANGUAGE.md](docs/SPEC_LANGUAGE.md)):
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

Run, visualize, fuzz, or replay:
```sh
npx stateflow validate tests/ui/dashboard.ui
npx stateflow graph tests/ui/dashboard.ui --mermaid
npx stateflow run tests/ui/dashboard.ui --base-url http://127.0.0.1:3000 --compact
npx stateflow run tests/ui/dashboard.ui --cdp http://127.0.0.1:9222 --compact   # Electron / Tauri
npx stateflow run tests/ui/dashboard.ui --record ./rec && npx stateflow replay ./rec
```

For mobile or native desktop, swap `@spatial-check/driver-web` for:
- [`@spatial-check/driver-android`](packages/drivers/driver-android/README.md) — ADB + UIAutomator2 (`tier1-bounds`, optional Tier-2 hook)
- [`@spatial-check/driver-ios`](packages/drivers/driver-ios/README.md) — WebDriverAgent + `#if DEBUG` Swift Tier-2 bridge
- [`@spatial-check/driver-desktop`](packages/drivers/driver-desktop/README.md) — macOS `AXUIElement` & Windows UIA

---

### Path C — Rust Library & Native CLI (`crates.io`)

```sh
cargo add spatial-check       # library: audit(), diff(), save_recording(), replay_recording()
cargo install spatial-check   # CLI binary: spatial-check-core <audit|diff|replay>
```

```rust
use spatial_check::{audit, diff, AuditOptions, DiffOptions, SpatialSnapshot};

let report = audit(&snapshots, &AuditOptions::default());
assert!(report.ok, "layout findings: {:?}", report.findings);
```

---

### Path D — AI Coding Agent MCP Servers (Stdio JSON-RPC 2.0)

Add one or both servers to Claude Code, Cursor, Codex, or Antigravity:

```json
{
  "mcpServers": {
    "stateflow": {
      "command": "npx",
      "args": ["-y", "@spatial-check/stateflow", "mcp"]
    },
    "spatial-check": {
      "command": "npx",
      "args": ["-y", "@spatial-check/core", "mcp"]
    }
  }
}
```

- **`stateflow mcp`** → `stateflow_validate`, `stateflow_graph`, `stateflow_run`
- **`spatial-check mcp`** → `spatial_audit`, `spatial_diff`
- Want an AI agent to set everything up in one prompt? Copy [docs/AGENT_SETUP_PROMPT.md](docs/AGENT_SETUP_PROMPT.md).

---

## Package Reference & Docs

| Package / Crate | README / Docs |
|---|---|
| [`@spatial-check/core`](packages/spatial-check/README.md) | Geometry engine, DOM probe, Playwright/CDP, WASM, recordings, CLI & MCP |
| [`@spatial-check/stateflow`](packages/stateflow/README.md) | `.ui` DSL parser, Mermaid exporter, planners, runner, CLI & MCP |
| [`@spatial-check/driver-web`](packages/drivers/driver-web/README.md) | Web & Electron/Tauri Playwright+CDP driver (`tier2-full-layout`) |
| [`@spatial-check/driver-android`](packages/drivers/driver-android/README.md) | Android ADB/UIAutomator2 driver & XML mapper |
| [`@spatial-check/driver-ios`](packages/drivers/driver-ios/README.md) | iOS WDA/XCTest driver, mapper & Swift `#if DEBUG` bridge |
| [`@spatial-check/driver-desktop`](packages/drivers/driver-desktop/README.md) | macOS AX & Windows UIA driver & mappers |
| `spatial-check` *(crates.io)* | Pure Rust library (`crates/spatial-check/`) + `spatial-check-core` binary + WASM |

**Deep-dive docs:**
- [docs/SPEC_LANGUAGE.md](docs/SPEC_LANGUAGE.md) — Concise `.ui` DSL syntax, verbs, multi-trigger aliases & rules.
- [docs/AGENT_SETUP_PROMPT.md](docs/AGENT_SETUP_PROMPT.md) — 1-prompt AI agent setup guide.
- [INTERFACE.md](INTERFACE.md) — Canonical `SpatialSnapshot`, `Finding`, shared thresholds & v1 recording format.
- [DESIGN_SPEC.md](DESIGN_SPEC.md) — Architecture & capability-tiered `AppDriver` contract.
- [examples/README.md](examples/README.md) — Runnable HTML bug scenes, `.ui` specs, hooks & custom adapters.
- [CHANGELOG.md](CHANGELOG.md) & [RELEASING.md](RELEASING.md) — Keep a Changelog 1.1.0 & 1-click publishing.

## Local Development

```sh
npm install            # link workspaces & Playwright
npm test               # JS + WASM + parity + Stateflow + driver unit suites
npm run test:e2e       # live headless-Chromium E2E tests
npm run build:wasm     # rebuild packages/spatial-check/wasm/spatial_check.wasm
npm run test:rust      # Rust unit, stress & CLI tests
```

## License

MIT — see [LICENSE](LICENSE).
