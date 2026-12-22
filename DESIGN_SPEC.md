# Stateflow & `spatial-check` Architecture

> **Status:** Implemented (`M0`–`M3` complete — all packages, drivers, WASM core, CLI & MCP shipped and tested).  
> For `.ui` syntax see [docs/SPEC_LANGUAGE.md](docs/SPEC_LANGUAGE.md). For geometry schemas & recording format see [INTERFACE.md](INTERFACE.md).

---

## 1. Layered Architecture

```mermaid
flowchart TD
  DSL[".ui Stateflow Spec + optional hooks.mjs"] --> Parser["Parser &amp; Validator<br/>packages/stateflow/src/parser.mjs"]
  Parser --> IR["Canonical JSON StateGraphIR<br/>+ Mermaid Export"]
  IR --> Planners["Planners (planner.mjs)<br/>smart | all-paths | explicit | fuzz + shrink"]
  Planners --> Drivers["Capability-Tiered AppDrivers<br/>Web/Electron · Android · iOS · Desktop"]
  Drivers --> Oracle["Dual Fast Oracle (runner.mjs)<br/>spatial-check (JS/WASM) + ARIA Semantics + diff()"]
  Oracle --> Out["Compact Agent/CLI/MCP Reports<br/>+ Failure Screenshots + SHA-256 Recordings"]
```

---

## 2. Core Design Decisions (`D-001`–`D-008`)

- **Platform-agnostic core + capability tiers (`D-001`):** Drivers declare `tier1-bounds` (bounds/hierarchy/semantics available everywhere) or `tier2-full-layout` (adds `overflow: hidden` scroll clipping & CSS Grid tracks). Unsupported Tier-2 rules report `skipped` explicitly instead of false-passing. `GRID_ROW_CRUSH` needs CSS Grid tracks, so native Tier-2 drivers skip it.
- **Dual human + AI agent ergonomics (`D-002`, `D-003`, `D-006`):** `.ui` specs stay PR-readable while compiling deterministically to JSON `StateGraphIR`, supporting one-line multi-trigger & alias combos (`click|tap`, `press Escape | click outside`, `alias confirm = click | tap | press Enter`) and companion `hooks` (`do fn()`).
- **Graph planners (`D-004`):** `smart` (default) achieves 100% reachable state & transition-variant coverage while following live return edges to minimize app resets; `all-paths` enumerates cycle-free paths; `explicit` runs named `flow` blocks; `fuzz` runs seeded Mulberry32 walks with prefix-binary-search + cycle-elimination shrinking (`shrinkTrace`).
- **Dual fast oracle (`D-005`):** Drivers with `setViewport` run the whole plan once per viewport. Coverage counts what every viewport reached. Every reached state runs geometry invariants (`spatial-check`) + semantic visibility assertions (`see` / `not see`) + optional transition `diff()`. Screenshots are captured **only on failure**, `capture screenshot`, or `--screenshots`.
- **Unified JS / Rust / WASM engine (`D-007`, `D-008`):** `crates/spatial-check` compiles both natively (`spatial-check-core`) and to zero-dependency `wasm32-unknown-unknown` (`spatial_check.wasm`), loaded transparently via `packages/spatial-check/src/wasm.mjs` with pure-JS fallback. JS is the reference engine: Rust ports each detector (`detect.rs`) and `engine-parity.test.mjs` requires identical reports on random layouts.

---

## 3. Capability-Tiered `AppDriver` Contract

Every driver implements:
- `capabilities`: `{ platform, supportsViewportResize, supportsHover, supportsTouchTap, geometryTier, supportedAuditRules }`
- Lifecycle & execution: `start()`, `stop()`, `reset(entryUrl?)`, `perform(step, hooks?)`
- Optional: `setViewport(width)`. Drivers without it observe each state at all widths through `observeGeometry(viewports)`
- Observation: `observeSemantics() -> SemanticNode[]`, `observeGeometry(viewports?) -> SpatialSnapshot[]`, `screenshot(outPath)`

| Driver Package | Transport & Mapping | Tier |
|---|---|---|
| `@spatial-check/driver-web` (`packages/drivers/driver-web`) | Playwright + CDP `Emulation.setDeviceMetricsOverride`, Shadow-DOM/iframe DOM probe, `connectOverCDP` for Electron/Tauri | `tier2-full-layout` |
| `@spatial-check/driver-android` (`packages/drivers/driver-android`) | ADB + UIAutomator2 XML (`bounds` → logical dp) + optional Compose/View `tier2HookUrl` | `tier1-bounds` *(Tier 2 with hook)* |
| `@spatial-check/driver-ios` (`packages/drivers/driver-ios`) | WebDriverAgent HTTP (`XCUIElementSnapshot` in logical pt) + `simctl` + `#if DEBUG` `StateflowDebugBridge.swift` | `tier1-bounds` *(Tier 2 with Swift bridge)* |
| `@spatial-check/driver-desktop` (`packages/drivers/driver-desktop`) | macOS `AXUIElement` & Windows UIA window-relative JSON bridge mappers | `tier1-bounds` |

---

## 4. Verification Surfaces

- **Rust Core:** `cargo test` (`crates/spatial-check/tests/spatial_check_tests.rs`)
- **JS / WASM / Parity:** `packages/spatial-check/test/{unit,probe,cli,parity,wasm,browser}.test.mjs`
- **Stateflow Core & Live Chromium E2E:** `packages/stateflow/test/{parser,planner,runner,cli-mcp,e2e.browser}.test.mjs`
- **Platform Drivers:** `packages/drivers/driver-{web,android,ios,desktop}/test/*.test.mjs`
