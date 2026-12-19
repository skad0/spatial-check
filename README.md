# spatial-check & Stateflow

**Geometry-first visual verification + declarative `.ui` state-based testing for Web, Electron, Android, iOS, and Desktop.**

Instead of brittle pixel diffs (`toHaveScreenshot`) or slow vision-LLM screenshot loops, this monorepo combines two clean layers:
1. **`spatial-check`** — Pure geometry oracle (JS + Rust + `wasm32` WASM) that audits live rendered bounding boxes in `< 1 ms` and detects overflow, sibling/container overlap, container/popover clipping, CSS Grid crush, peer asymmetry, tap-target size, forbidden text, and before/after regressions with an intentional-vs-coincidental alignment filter.
2. **`stateflow`** — Human- and agent-readable `.ui` Stateflow DSL that compiles to canonical `StateGraphIR` + Mermaid diagrams, auto-generates minimal-reset test paths (`smart`, `all-paths`, `explicit`, seeded `fuzz` + shrinking), and runs a dual fast oracle (geometry + ARIA semantics + failure-only screenshots + SHA-256 offline replay) across pluggable platform drivers.

---

## Documentation Index

- [docs/SPEC_LANGUAGE.md](docs/SPEC_LANGUAGE.md) — Concise `.ui` Stateflow spec language reference (syntax, multi-trigger aliases, verbs, rules, CLI/MCP).
- [docs/AGENT_SETUP_PROMPT.md](docs/AGENT_SETUP_PROMPT.md) — **1-prompt copy-paste guide** to have an AI coding agent set up testing & MCP in any repo.
- [INTERFACE.md](INTERFACE.md) — Canonical `SpatialSnapshot`, `Finding`, shared thresholds, and unified v1 recording format.
- [DESIGN_SPEC.md](DESIGN_SPEC.md) — Architecture overview, capability-tiered driver contract, and platform mappings.
- [examples/README.md](examples/README.md) — Runnable HTML scenes, `.ui` specs, companion hooks, and custom adapters.
- [CHANGELOG.md](CHANGELOG.md) & [RELEASING.md](RELEASING.md) — Keep a Changelog 1.1.0 history & 1-click npm / crates.io release guide.
- [WORKFLOW.md](WORKFLOW.md) & [docs/decisions/DECISIONS.md](docs/decisions/DECISIONS.md) — Autonomous GitHub Issues workflow and decision registry.

---

## Quick Start

### 1. Declarative `.ui` Stateflow Testing (Recommended)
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

```sh
# Validate spec & export Mermaid graph
node packages/stateflow/src/cli.mjs validate examples/specs/dashboard.ui
node packages/stateflow/src/cli.mjs graph examples/specs/dashboard.ui --mermaid

# Run against live app (smart all-transitions coverage, compact JSON for agents)
node packages/stateflow/src/cli.mjs run examples/specs/dashboard.ui --base-url http://127.0.0.1:3000 --compact

# Save & replay SHA-256 recording offline (no browser, <200ms)
node packages/stateflow/src/cli.mjs run examples/specs/dashboard.ui --record ./rec
node packages/stateflow/src/cli.mjs replay ./rec
```

### 2. Direct `spatial-check` Usage (Playwright, CLI, WASM, Rust)
```ts
import { test, expect } from '@playwright/test';
import { spatialMatchers, capture, diff } from './packages/spatial-check/src/playwright.mjs';

expect.extend(spatialMatchers);

test('checkout layout passes across viewports', async ({ page }) => {
  await page.goto('http://localhost:3000/checkout');
  await expect(page).toPassSpatialAudit({ viewports: [1280, 768, 390] });
});
```

```sh
# CLI: audit, capture, record, diff, replay
node packages/spatial-check/src/cli.mjs audit http://localhost:3000 --viewports 1280,768,390 --compact
node packages/spatial-check/src/cli.mjs capture http://localhost:3000 --out before.json
node packages/spatial-check/src/cli.mjs diff before.json after.json
node packages/spatial-check/src/cli.mjs record http://localhost:3000 --out ./rec
node packages/spatial-check/src/cli.mjs replay ./rec
```

```js
// Optional Rust->WASM geometry engine (zero npm deps, automatic JS fallback)
import { loadWasmEngine } from './packages/spatial-check/src/wasm.mjs';
const engine = await loadWasmEngine();
const report = engine.audit(snapshots);
```

### 3. AI Coding Agent MCP Servers (Stdio JSON-RPC 2.0)
- **Stateflow MCP:** `node packages/stateflow/src/mcp.mjs` → `stateflow_validate`, `stateflow_graph`, `stateflow_run`
- **Spatial-Check MCP:** `node packages/spatial-check/src/mcp.mjs` → `spatial_audit`, `spatial_diff`

---

## Monorepo Layout

| Path | Role |
|---|---|
| `crates/spatial-check/` | Pure Rust geometry engine (`spatial-check-core` binary + `wasm32-unknown-unknown` cdylib) |
| `packages/spatial-check/` | Zero-dep JS geometry oracle, Shadow-DOM/iframe DOM probe, Playwright/CDP adapter, WASM loader, recordings, CLI & MCP |
| `packages/stateflow/` | `.ui` DSL parser, JSON `StateGraphIR`, Mermaid exporter, 4 graph planners + trace shrinking, dual oracle runner, CLI & MCP |
| `packages/drivers/driver-web/` | Web & Electron/Tauri Playwright+CDP driver (`tier2-full-layout`) |
| `packages/drivers/driver-android/` | Android ADB/UIAutomator2 XML driver (`tier1-bounds`, optional Compose/View Tier-2 hook) |
| `packages/drivers/driver-ios/` | iOS WDA/XCTest driver (`tier1-bounds`) + `#if DEBUG` Swift `UIWindow` Tier-2 bridge |
| `packages/drivers/driver-desktop/` | Native macOS `AXUIElement` & Windows UIA drivers (`tier1-bounds`) |
| `examples/` | HTML bug scenes, multi-state apps, `.ui` specs, companion hooks & Origami adapter |
