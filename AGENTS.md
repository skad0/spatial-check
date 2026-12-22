# Agent Operating Instructions (`spatial-check` / Stateflow)

This repository is operated as an **autonomous agentic engineering workspace**. No human-scrum ceremony is needed. Keep moving continuously across unblocked work.

## Source of Truth
1. [docs/SPEC_LANGUAGE.md](docs/SPEC_LANGUAGE.md) — Concise `.ui` language. Behaviour users rely on is also described in [docs/RULES.md](docs/RULES.md), [docs/CLI.md](docs/CLI.md) and [docs/API.md](docs/API.md); `scripts/docs.test.mjs` checks them against the code, so update them in the same commit.
2. [DESIGN_SPEC.md](DESIGN_SPEC.md) — Layered architecture and capability-tiered `AppDriver` contract.
3. [INTERFACE.md](INTERFACE.md) — `SpatialSnapshot`, `Finding` and the v1 recording format.
4. [docs/decisions/DECISIONS.md](docs/decisions/DECISIONS.md) — Active architectural/DSL decisions (`D-001`..`D-xxx`) and issue mappings.
5. [WORKFLOW.md](WORKFLOW.md) — Autonomous GitHub Issues/Milestones execution loop and **Decision-Change Propagation Protocol**.

## Quick Execution Rules
- **Pick work automatically:** Query the lowest open Milestone for open issues labeled `agent:ready` whose `Depends On` issues are all closed.
- **Claim & ship:** Swap `agent:ready` → `agent:in-progress`, implement, verify with executable checks, commit (`Closes #N`), push, and post a terse verification comment before closing `#N`. Then immediately take the next `agent:ready` issue.
- **Propagate changing decisions on the go:** If code reality or a better design invalidates an active decision `D-xxx`, **do not silently diverge** and **do not stall waiting on a human** (unless it crosses an irreversible/external boundary). Amend `D-xxx` in `docs/decisions/DECISIONS.md`, update `DESIGN_SPEC.md`, comment on the Decision Tracker issue, and immediately update/supersede every open Delivery Issue listed under `D-xxx`.
- **Never stop on a single blocker:** If an issue hits a true external blocker (missing credentials, hardware/Xcode/Android SDK, external publishing, irreversible product fork), label it `agent:blocked-human`, leave a 3-line unblock note, and **immediately move to the next `agent:ready` issue**.
