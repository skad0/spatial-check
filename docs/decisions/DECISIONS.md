# Decision Registry (`D-001` – `D-008`)

Living index of architectural, DSL, and contract decisions. Follow the **Decision-Change Propagation Protocol** in [WORKFLOW.md](../../WORKFLOW.md) whenever any decision changes. Query live impacted issues dynamically with `node scripts/agent-queue.mjs --decision D-xxx`.

| ID | Status | Decision Summary | Spec |
|---|---|---|---|
| **D-001** | `active` | Platform-agnostic core + capability-tiered `AppDriver` (`tier1-bounds` vs `tier2-full-layout`); Web/Electron, Android, iOS, Desktop. | [DESIGN_SPEC.md §3](../../DESIGN_SPEC.md#3-capability-tiered-appdriver-contract) |
| **D-002** | `active` | Dual audience (engineers + AI coding agents): PR-readable specs, deterministic IR, token-compact reports. | [SPEC_LANGUAGE.md](../SPEC_LANGUAGE.md) |
| **D-003** | `active` | Custom **Stateflow `.ui` DSL** compiling to canonical JSON `StateGraphIR` + Mermaid `stateDiagram-v2`. | [SPEC_LANGUAGE.md](../SPEC_LANGUAGE.md) |
| **D-004** | `active` | Planners: `smart` (default, minimal resets), `all-paths`, `explicit`, and seeded `fuzz` + `shrinkTrace`. | [DESIGN_SPEC.md §2](../../DESIGN_SPEC.md#2-core-design-decisions-d-001d-008) |
| **D-005** | `amended` | **Before:** each flow ran once at desktop width and only geometry was re-captured per viewport. **After:** the whole plan runs once per viewport; assertions retry; failed actions are steps. Evidence: resizing mid-flow closed menus and broke later steps, mobile-only controls were untestable, and mobile failures got a 1280px screenshot (#30, #31, #32). Dual fast oracle (geometry + ARIA semantics + transition `diff()`); screenshots only on failure or explicit opt-in. | [DESIGN_SPEC.md §2](../../DESIGN_SPEC.md#2-core-design-decisions-d-001d-008) |
| **D-006** | `active` | Semantic verbs + one-line multi-trigger/alias combos (`click\|tap`, `press Escape \| click outside`, `alias`, `then`) + companion `hooks` (`do fn()`). | [SPEC_LANGUAGE.md](../SPEC_LANGUAGE.md) |
| **D-007** | `active` | Layered monorepo (`@spatial-check/core` + `@spatial-check/stateflow` + `@spatial-check/driver-*`) with shared JSON IR & Rust→WASM core. | [DESIGN_SPEC.md §1](../../DESIGN_SPEC.md#1-layered-architecture) |
| **D-008** | `amended` | **Before:** JS and Rust kept separate algorithms compared by finding signature on a few fixtures. **After:** the JS engine is the reference; Rust ports it detector by detector and a random differential test requires identical reports. Evidence: 88% of random audits and 58% of diffs disagreed (#25). Also: hardened geometry oracle (non-leaf overlap, scrollable grid, Shadow DOM/iframes, worsening `diff`, unified v1 recordings & Rust↔JS parity). | [INTERFACE.md](../../INTERFACE.md) |
