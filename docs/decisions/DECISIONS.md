# Decision Registry (`D-001` – `D-008`)

Living index of architectural, DSL, and contract decisions. Follow the **Decision-Change Propagation Protocol** in [WORKFLOW.md](../../WORKFLOW.md) whenever any decision changes.

> **GitHub Decision Tracker:** [#1](https://github.com/skad0/spatial-check/issues/1)

| ID | Status | Decision Summary | Spec | Delivery Issues (All Shipped) |
|---|---|---|---|---|
| **D-001** | `active` | Platform-agnostic core + capability-tiered `AppDriver` (`tier1-bounds` vs `tier2-full-layout`); Web/Electron, Android, iOS, Desktop. | [DESIGN_SPEC.md §3](../../DESIGN_SPEC.md#3-capability-tiered-appdriver-contract) | `#3`, `#8`, `#9`, `#11`, `#12`, `#13`, `#16` |
| **D-002** | `active` | Dual audience (engineers + AI coding agents): PR-readable specs, deterministic IR, token-compact reports. | [SPEC_LANGUAGE.md](../SPEC_LANGUAGE.md) | `#5`, `#6`, `#10` |
| **D-003** | `active` | Custom **Stateflow `.ui` DSL** compiling to canonical JSON `StateGraphIR` + Mermaid `stateDiagram-v2`. | [SPEC_LANGUAGE.md](../SPEC_LANGUAGE.md) | `#6`, `#10` |
| **D-004** | `active` | Planners: `smart` (default, minimal resets), `all-paths`, `explicit`, and seeded `fuzz` + `shrinkTrace`. | [DESIGN_SPEC.md §2](../../DESIGN_SPEC.md#2-core-design-decisions-d-001d-008) | `#7`, `#10` |
| **D-005** | `active` | Dual fast oracle (geometry + ARIA semantics + transition `diff()`); screenshots only on failure or explicit opt-in. | [DESIGN_SPEC.md §2](../../DESIGN_SPEC.md#2-core-design-decisions-d-001d-008) | `#2`, `#3`, `#8`, `#9`, `#10`, `#11`, `#12`, `#13`, `#16` |
| **D-006** | `active` | Semantic verbs + one-line multi-trigger/alias combos (`click\|tap`, `press Escape \| click outside`, `alias`, `then`) + companion `hooks` (`do fn()`). | [SPEC_LANGUAGE.md](../SPEC_LANGUAGE.md) | `#6`, `#7`, `#8`, `#9`, `#11`, `#12` |
| **D-007** | `active` | Layered monorepo (`spatial-check` + `stateflow` + `drivers/*`) with shared JSON IR & Rust→WASM core. | [DESIGN_SPEC.md §1](../../DESIGN_SPEC.md#1-layered-architecture) | `#4`, `#5`, `#6`, `#8`, `#14`, `#15` |
| **D-008** | `active` | Harden `spatial-check` oracle (non-leaf overlap, scrollable grid, Shadow DOM/iframes, worsening `diff`, unified recordings & parity). | [ANALYSIS.md](../../ANALYSIS.md) | `#2`, `#3`, `#4`, `#5`, `#14`, `#15` |

## Amendment Log
- **2026-12-19:** Locked `D-001`–`D-008` and shipped all 4 Milestones (`M0`–`M3`, issues `#2`–`#16`) cleanly with 0 open delivery issues.
