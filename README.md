# spatial-check & Stateflow

**Geometry-first visual verification + declarative `.ui` state-based testing for Web, Electron, Android, iOS, and Desktop.**

Instead of brittle pixel diffs (`toHaveScreenshot`) or slow vision-LLM screenshot loops, this repo provides two composable layers:
1. **`@spatial-check/core`** (JS/TS + Rust + bundled `wasm32` WASM) — Pure geometry oracle that audits live rendered bounding boxes in `< 1 ms` and detects horizontal overflow, sibling & non-leaf container overlap, container/popover clipping, CSS Grid row crush, peer asymmetry, tap-target size, forbidden text, and before/after regressions with an intentional-vs-coincidental alignment filter.
2. **`@spatial-check/stateflow`** — Human- and agent-readable `.ui` Stateflow DSL that compiles to canonical `StateGraphIR` + Mermaid diagrams, auto-generates minimal-reset test paths (`smart`, `all-paths`, `explicit`, seeded `fuzz` + shrinking), and runs a dual fast oracle (geometry + ARIA semantics + failure-only screenshots + SHA-256 offline replay) across pluggable platform drivers.

---

## Installation

### Web / Electron / Tauri (Stateflow + Playwright)
```sh
npm install -D @spatial-check/stateflow @spatial-check/driver-web playwright
npx playwright install chromium
```

### Direct Geometry Audits & Playwright Matchers Only
```sh
npm install -D @spatial-check/core playwright
```

### Native Mobile & Desktop Drivers
```sh
# Android (ADB + UIAutomator2 XML, optional Compose/View Tier-2 debug hook)
npm install -D @spatial-check/stateflow @spatial-check/driver-android

# iOS (WebDriverAgent/XCTest + optional #if DEBUG Swift UIWindow Tier-2 bridge)
npm install -D @spatial-check/stateflow @spatial-check/driver-ios

# Native Desktop (macOS AXUIElement & Windows UIA)
npm install -D @spatial-check/stateflow @spatial-check/driver-desktop
```

### Rust Crate & Native CLI (`crates.io`)
```sh
cargo add spatial-check       # library (audit, diff, recordings)
cargo install spatial-check   # installs `spatial-check-core` native binary
```

---

## Quick Start

### 1. Declarative `.ui` Stateflow Testing (Recommended)
Create `tests/ui/dashboard.ui` (see [docs/SPEC_LANGUAGE.md](docs/SPEC_LANGUAGE.md) for the full syntax):

```text
app Dashboard @ 1280, 768, 390
base "http://127.0.0.1:3000"
always: layout: strict, tap >= 24px

state Overview (open "/dashboard.html"):
  see heading "Workspace Dashboard", button "Export CSV"
  -> click|tap "Export CSV" => ExportModal

state ExportModal:
  see dialog "Export report", button "Download"
  capture screenshot
  -> press Escape | click|tap "Cancel" => Overview
```

Run via the installed `stateflow` CLI:
```sh
# Validate spec & export Mermaid state diagram
npx stateflow validate tests/ui/dashboard.ui
npx stateflow graph tests/ui/dashboard.ui --mermaid

# Run against live app (smart all-transitions coverage, compact JSON for agents)
npx stateflow run tests/ui/dashboard.ui --base-url http://127.0.0.1:3000 --compact

# Save & replay SHA-256 recording offline (no browser, <200ms)
npx stateflow run tests/ui/dashboard.ui --record ./rec
npx stateflow replay ./rec
```

For Electron or Tauri apps, attach over CDP:
```sh
npx stateflow run tests/ui/app.ui --cdp http://127.0.0.1:9222 --compact
```

### 2. Direct `@spatial-check/core` Usage (Playwright, CLI, WASM, Rust)
```ts
import { test, expect } from '@playwright/test';
import { spatialMatchers } from '@spatial-check/core/playwright';

expect.extend(spatialMatchers);

test('checkout layout passes across viewports', async ({ page }) => {
  await page.goto('http://localhost:3000/checkout');
  await expect(page).toPassSpatialAudit({ viewports: [1280, 768, 390] });
});
```

```sh
# CLI: audit, capture, record, diff, replay
npx spatial-check audit http://localhost:3000 --viewports 1280,768,390 --compact
npx spatial-check capture http://localhost:3000 --out before.json
npx spatial-check diff before.json after.json
npx spatial-check record http://localhost:3000 --out ./rec
npx spatial-check replay ./rec
```

```js
// Pure JS or bundled Rust->WASM geometry engine (zero npm deps, automatic JS fallback)
import { loadWasmEngine } from '@spatial-check/core/wasm';

const engine = await loadWasmEngine();
const report = engine.audit(snapshots);
```

### 3. AI Coding Agent MCP Servers (Stdio JSON-RPC 2.0)
Add either or both servers to your MCP client config (Claude Code, Cursor, Codex, Antigravity):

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

- **Stateflow MCP** (`stateflow mcp`) exposes `stateflow_validate`, `stateflow_graph`, `stateflow_run`.
- **Spatial-Check MCP** (`spatial-check mcp`) exposes `spatial_audit`, `spatial_diff`.
- Want an AI agent to wire everything up in your app automatically? Paste [docs/AGENT_SETUP_PROMPT.md](docs/AGENT_SETUP_PROMPT.md).

---

## Documentation

- [docs/SPEC_LANGUAGE.md](docs/SPEC_LANGUAGE.md) — Concise `.ui` Stateflow spec language reference (syntax, multi-trigger aliases, verbs, rules, CLI/MCP).
- [docs/AGENT_SETUP_PROMPT.md](docs/AGENT_SETUP_PROMPT.md) — **1-prompt copy-paste guide** to have an AI coding agent set up testing & MCP in any repo.
- [INTERFACE.md](INTERFACE.md) — Canonical `SpatialSnapshot`, `Finding`, shared thresholds, and unified v1 SHA-256 recording format.
- [DESIGN_SPEC.md](DESIGN_SPEC.md) — Layered architecture, capability-tiered driver contract, and platform mappings.
- [examples/README.md](examples/README.md) — Runnable HTML bug scenes, multi-state apps, `.ui` specs, companion hooks, and custom adapters.
- [CHANGELOG.md](CHANGELOG.md) & [RELEASING.md](RELEASING.md) — Keep a Changelog 1.1.0 history & 1-click npm / crates.io release guide.

---

## Packages & Monorepo Layout

| Package / Crate | Path | Role |
|---|---|---|
| `spatial-check` *(crates.io)* | `crates/spatial-check/` | Pure Rust geometry engine (`spatial-check-core` binary + `wasm32-unknown-unknown` cdylib) |
| `@spatial-check/core` | `packages/spatial-check/` | Zero-dep JS geometry oracle, Shadow-DOM/iframe DOM probe, Playwright/CDP adapter, bundled WASM loader, recordings, CLI & MCP |
| `@spatial-check/stateflow` | `packages/stateflow/` | `.ui` DSL parser, JSON `StateGraphIR`, Mermaid exporter, 4 graph planners + trace shrinking, dual oracle runner, CLI & MCP |
| `@spatial-check/driver-web` | `packages/drivers/driver-web/` | Web & Electron/Tauri Playwright+CDP driver (`tier2-full-layout`) |
| `@spatial-check/driver-android` | `packages/drivers/driver-android/` | Android ADB/UIAutomator2 XML driver (`tier1-bounds`, optional Compose/View Tier-2 hook) |
| `@spatial-check/driver-ios` | `packages/drivers/driver-ios/` | iOS WDA/XCTest driver (`tier1-bounds`) + `#if DEBUG` Swift `UIWindow` Tier-2 bridge |
| `@spatial-check/driver-desktop` | `packages/drivers/driver-desktop/` | Native macOS `AXUIElement` & Windows UIA drivers (`tier1-bounds`) |
| *Examples* | `examples/` | HTML layout bug scenes, multi-state apps, `.ui` specs, companion hooks & custom graph adapter |

## Local Development

```sh
npm install                  # link workspaces & Playwright
npm test                     # JS + WASM + parity + Stateflow + driver unit suites
npm run test:e2e             # live headless-Chromium E2E tests
npm run build:wasm           # rebuild packages/spatial-check/wasm/spatial_check.wasm
npm run test:rust            # Rust core unit, stress & CLI tests
```

## License

MIT — see [LICENSE](LICENSE).
