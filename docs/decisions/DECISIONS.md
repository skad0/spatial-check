# Decision Registry (`D-001` – `D-008`)

Living index of architectural, DSL, and contract decisions. Whenever a decision changes during implementation, follow the **Decision-Change Propagation Protocol** in [WORKFLOW.md](../../WORKFLOW.md#4-decision-change-propagation-protocol-updating-delivery-on-the-go) and update every linked GitHub Delivery Issue immediately.

> **GitHub Decision Tracker Issue:** [#1](https://github.com/skad0/spatial-check/issues/1)

| ID | Status | Decision Summary | Spec Section | Impacted Delivery Issues |
|---|---|---|---|---|
| **D-001** | `active` | **Platform-agnostic core + capability-tiered `AppDriver` contract (`tier1-bounds` vs `tier2-full-layout`)** from day 1; ship Web/Electron (CDP) first, then Android (UIAutomator + optional Compose hook) & iOS (WDA + optional Swift hook). | [DESIGN_SPEC.md §4](../../DESIGN_SPEC.md#4-platform-agnostic-driver-contract--cross-platform-bridge-verification) | `#3`, `#8`, `#9`, `#11`, `#12`, `#13` |
| **D-002** | `active` | **Dual audience (engineers + AI coding agents):** specs must be PR-readable like product docs, strictly parseable into a deterministic AST/IR, and produce compact token-efficient failure reports. | [DESIGN_SPEC.md §1, §3](../../DESIGN_SPEC.md#1-design-decisions-locked-in) | `#5`, `#6`, `#10` |
| **D-003** | `active` | **Custom "Stateflow" DSL (`.ui`)** with arrow transition syntax (`-> action => State`), compiling to canonical JSON `StateGraphIR` + Mermaid diagram export. | [DESIGN_SPEC.md §3](../../DESIGN_SPEC.md#3-the-stateflow-dsl-ui-specification) | `#6`, `#10` |
| **D-004** | `active` | **Planner strategies:** `smart` (all-transitions coverage reusing return edges) by default; opt-in `all-paths`, `explicit` named flows, and seeded `fuzz N` with minimal reproducer shrinking. | [DESIGN_SPEC.md §5](../../DESIGN_SPEC.md#5-planner--execution-strategies) | `#7`, `#10` |
| **D-005** | `active` | **Dual fast oracle at every state:** Geometry invariants (`spatial-check`) + Semantic/ARIA state assertions (`see`/`not see`) + transition `diff()`. Screenshots captured **only on failure** or explicit opt-in (`capture screenshot` / `--screenshots`). | [DESIGN_SPEC.md §1, §2](../../DESIGN_SPEC.md#2-layered-architecture) | `#2`, `#3`, `#8`, `#9`, `#10`, `#11`, `#12`, `#13` |
| **D-006** | `active` | **Rich semantic verbs + multi-trigger/alias combinations in one sentence** (`click\|tap`, `press Escape \| click outside`, `alias confirm = click \| tap \| press Enter`, `then` chains) + reusable `setup` blocks + companion `hooks` escape hatch (`do seedCart()`). | [DESIGN_SPEC.md §3.2–3.3](../../DESIGN_SPEC.md#32-how-multi-trigger--alias-combinations-work-1-sentence--multi-input-verification) | `#6`, `#7`, `#8`, `#9`, `#11`, `#12` |
| **D-007** | `active` | **Layered monorepo architecture:** harden `packages/spatial-check` as the pure geometry oracle; build `packages/stateflow` (DSL/IR/Planners/Runner/CLI/MCP) and `packages/drivers/*` cleanly on top with shared JSON IR for future Rust/WASM acceleration. | [DESIGN_SPEC.md §7](../../DESIGN_SPEC.md#7-proposed-monorepo-layout--phased-build-plan) | `#4`, `#5`, `#6`, `#8`, `#14` |
| **D-008** | `active` | **Hardening `spatial-check` before/alongside Stateflow:** fix non-leaf container overlap, scrollable `GRID_ROW_CRUSH`, Shadow DOM/iframe traversal, worsening-defect `diff()`, unified JS↔Rust recordings, hardcoded paths, and real Rust↔JS conformance tests. | [DESIGN_SPEC.md §6](../../DESIGN_SPEC.md#6-hardening-spatial-check-closing-gaps-found-in-analysismd) | `#2`, `#3`, `#4`, `#5`, `#14` |

---

## Amendment Log

- **2026-12-19:** Initial baseline `D-001` through `D-008` locked from `/grill-me` architecture interview, documented in [DESIGN_SPEC.md](../../DESIGN_SPEC.md), and mapped to GitHub Issues `#1`–`#14` across Milestones `M0`–`M3`.
