# spatial-check & Stateflow

**Geometry-first visual verification + declarative `.ui` state-based UI testing for Web, Electron, Android, iOS, Desktop, and Rust.**

> **Quick Links:**
> [Chains & Stack](#how-the-pieces-chain-together) ·
> [Pick What You Need](#pick-what-you-need-use-separately-or-together) ·
> [Output Formats](#output--report-formats) ·
> [Quick Start](#quick-start) ·
> [`.ui` Spec Language](docs/SPEC_LANGUAGE.md) ·
> [1-Prompt Agent Setup](docs/AGENT_SETUP_PROMPT.md) ·
> [Examples](examples/README.md) ·
> [Schema & Thresholds](INTERFACE.md) ·
> [Architecture](DESIGN_SPEC.md) ·
> [Publishing](RELEASING.md)

Pixel screenshot diffs (`toHaveScreenshot`) break on font anti-aliasing and dynamic data; vision-LLM loops are slow and costly. **spatial-check** instead inspects live rendered bounding boxes and layout metrics in **`< 1 ms`**, catching real visual bugs deterministically with compact reports (~300 tokens for AI agents). **Stateflow** layers a readable `.ui` state-machine DSL on top to auto-explore UI states and transitions across platforms.

---

## How the Pieces Chain Together

```mermaid
flowchart LR
  Spec[".ui Spec + hooks.mjs"] --> SF["@spatial-check/stateflow<br/>parse · plan · dual oracle"]
  SF --> DRV["@spatial-check/driver-*<br/>web · android · ios · desktop"]
  DRV --> CORE["@spatial-check/core<br/>JS · Rust · WASM oracle"]
  URL["Live URL / Playwright / Custom Tree"] --> CORE
  CORE --> OUT["Terminal · --json · --compact/MCP<br/>Mermaid · Failure PNG · SHA-256 Replay"]
```

**4 Common Usage Chains:**
1. **Direct Layout Audit (Standalone):** `Playwright test or Live URL` → [`@spatial-check/core`](packages/spatial-check/README.md) → Terminal / `--json` / `--compact` / MCP
2. **Full Declarative State Testing:** [`.ui` Spec](docs/SPEC_LANGUAGE.md) → [`@spatial-check/stateflow`](packages/stateflow/README.md) → [`driver-web`](packages/drivers/driver-web/README.md) *(or `android` / `ios` / `desktop`)* → `@spatial-check/core` → Coverage + Layout/Semantic Report + Failure PNGs + SHA-256 Recording
3. **Offline CI Replay (`< 200 ms`, No Browser):** `journey.json + blobs/<sha256>.json` → `npx spatial-check replay` / `npx stateflow replay` / Rust `spatial-check-core replay`
4. **Native / Custom Tree Audit (No `.ui` Spec):** `Android XML / iOS WDA / macOS AX / Windows UIA / Custom Canvas` → Driver Mapper *(or [examples/origami-adapter.mjs](examples/origami-adapter.mjs))* → `@spatial-check/core` or Rust/WASM `audit()` / `diff()`

---

## Pick What You Need (Use Separately or Together)

| Goal | Install | Works Standalone? | Usage Guide |
|---|---|---|---|
| **Audit Playwright tests, live URLs, CI recordings, or custom UI trees** | `@spatial-check/core` *(+ optional `playwright`)* | **Yes** — zero Stateflow required | [Core README](packages/spatial-check/README.md) |
| **Declarative `.ui` specs, Mermaid graphs, test planning & offline replay** | `@spatial-check/stateflow` | **Yes** — add a driver to run live apps | [Stateflow README](packages/stateflow/README.md) · [Spec Ref](docs/SPEC_LANGUAGE.md) |
| **Run `.ui` specs on Web, Electron, or Tauri** | `@spatial-check/stateflow` + `@spatial-check/driver-web` + `playwright` | Also reuses an existing Playwright `page` | [Web Driver README](packages/drivers/driver-web/README.md) |
| **Run `.ui` specs (or audit raw XML) on Android** | `@spatial-check/driver-android` *(+ `stateflow` or `core`)* | `androidXmlToSpatial()` works standalone | [Android Driver README](packages/drivers/driver-android/README.md) |
| **Run `.ui` specs (or audit WDA/UIKit trees) on iOS** | `@spatial-check/driver-ios` *(+ `stateflow` or `core`)* | `iosTreeToSpatial()` works standalone | [iOS Driver README](packages/drivers/driver-ios/README.md) |
| **Run `.ui` specs (or audit macOS AX / Windows UIA)** | `@spatial-check/driver-desktop` *(+ `stateflow` or `core`)* | `macosAxToSpatial()` / `windowsUiaToSpatial()` standalone | [Desktop Driver README](packages/drivers/driver-desktop/README.md) |
| **Pure Rust library / native CLI (`spatial-check-core`)** | `cargo add spatial-check` / `cargo install spatial-check` | **Yes** — exact JS/WASM rule & recording parity | [Rust Path C](#path-c--rust-library--native-cli-cratesio) · [Schema](INTERFACE.md) |

---

## What Layout Bugs It Catches

- **Single-state `audit()` (no baseline needed):**
  `HORIZONTAL_OVERFLOW` · `UNINTENDED_OVERLAP` *(leaves & sibling containers)* · `CONTAINER_CLIP` *(overflow-hidden text/child truncation)* · `POPOVER_CLIP` *(dropdowns/menus clipped by ancestor or viewport)* · `GRID_ROW_CRUSH` · `PEER_ASYMMETRY` · `TARGET_TOO_SMALL` *(opt-in tap target size)* · `FORBIDDEN_TEXT` *(opt-in regex for leaked IDs / `{{tokens}}`)*
- **Before/after `diff()` (with Intentional vs. Coincidental Alignment Filter):**
  `OVERLAP` · `GAP_COLLAPSE` · `ALIGNMENT_DRIFT` · `CONTAINER_CLIP` · `GRID_ROW_CRUSH` · `PEER_ASYMMETRY` · `BREAKPOINT_OVERFLOW`

---

## Output & Report Formats

| Format | Trigger | Best For | Reference |
|---|---|---|---|
| **Human Terminal Table** | Default CLI output | Local dev & CI logs | [format.mjs](packages/spatial-check/src/format.mjs) · [runner.mjs](packages/stateflow/src/runner.mjs) |
| **Full Structured JSON** | `--json` / JS & Rust API | Programmatic CI gates & tooling | [INTERFACE.md §3](INTERFACE.md#3-return-shape) |
| **Compact Agent JSON (~300 tokens)** | `--compact` / MCP servers | AI coding agents (Claude, Codex, Cursor, Antigravity) | [Core MCP](#path-d--ai-coding-agent-mcp-servers-stdio-json-rpc-20) |
| **Mermaid `stateDiagram-v2` & IR** | `stateflow graph --mermaid \| --ir \| --plan` | PR diagrams, docs & execution plan inspection | [docs/SPEC_LANGUAGE.md](docs/SPEC_LANGUAGE.md) |
| **Failure-Only PNG Screenshots** | Automatic on failure, `capture screenshot`, or `--screenshots` | Fast visual triage without baseline PNG bloat | [DESIGN_SPEC.md](DESIGN_SPEC.md) |
| **SHA-256 Recording Bundle** | `--record <dir>` / `replay <dir>` | Deterministic offline CI replay (`< 200 ms`, no browser) | [INTERFACE.md §4](INTERFACE.md#4-canonical-defaults--unified-recording-format-v1) |
| **HTML Visual / JUnit XML / SARIF 2.1.0** | *Planned (Milestone M4)* | Rich browser artifacts, CI summaries & GitHub Code Scanning | [#17](https://github.com/skad0/spatial-check/issues/17) · [#18](https://github.com/skad0/spatial-check/issues/18) · [#19](https://github.com/skad0/spatial-check/issues/19) |

Exact `--compact` output examples:
```json
// @spatial-check/core (`spatial-check audit ... --compact`)
{"ok":false,"mode":"audit","ms":0.24,"vps":["desktop-1280","mobile-390"],"total":1,"findings":[{"k":"HORIZONTAL_OVERFLOW","vp":"mobile-390","id":"[data-testid=\"hero-card\"]","m":{"overflowRightPx":58,"viewportWidthPx":390}}]}

// @spatial-check/stateflow (`stateflow run ... --compact`)
{"ok":false,"app":"ActionMenuJourney","strategy":"smart","platform":"web","tier":"tier2-full-layout","ms":412,"cov":{"s":"3/3","t":"3/3"},"total":1,"unique":1,"failures":[{"state":"BrokenMenu","via":"click|tap \"Open broken menu\"","k":"POPOVER_CLIP","vp":"desktop-1280","id":"[data-testid=\"action-menu\"]","m":{"clippedBottomPx":44}}]}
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

## Documentation Map

| Guide / Reference | What You'll Find |
|---|---|
| [docs/SPEC_LANGUAGE.md](docs/SPEC_LANGUAGE.md) | Concise `.ui` DSL syntax, verbs, multi-trigger aliases (`click\|tap`, `\|`), rules & CLI/MCP flags |
| [docs/AGENT_SETUP_PROMPT.md](docs/AGENT_SETUP_PROMPT.md) | 1-prompt copy-paste instructions to have an AI agent set up testing + MCP in any repo |
| [examples/README.md](examples/README.md) | Runnable HTML bug scenes, multi-state `.ui` specs, companion hooks & custom canvas adapter |
| [INTERFACE.md](INTERFACE.md) | Canonical `SpatialSnapshot`, `SpatialNode`, `Finding`, shared thresholds & v1 SHA-256 recording format |
| [DESIGN_SPEC.md](DESIGN_SPEC.md) | Layered architecture, capability tiers (`tier1-bounds` vs `tier2-full-layout`) & `AppDriver` contract |
| [CHANGELOG.md](CHANGELOG.md) & [RELEASING.md](RELEASING.md) | Keep a Changelog 1.1.0 history & 1-click npm / crates.io release workflow |
| [AGENTS.md](AGENTS.md) & [WORKFLOW.md](WORKFLOW.md) | Autonomous agent operating instructions, GitHub Milestones/Issues loop & decision registry |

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
