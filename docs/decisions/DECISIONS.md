# Decisions

Choices that shape the code, with the reason for each. To change one, follow the [propagation steps](../../WORKFLOW.md#4-decision-change-propagation-protocol-updating-delivery-on-the-go). `node scripts/agent-queue.mjs --decision D-005` lists the open issues it affects.

| ID | Status | Decision | Why |
|---|---|---|---|
| **D-001** | active | Drivers declare what they can measure (`tier1-bounds` or `tier2-full-layout`). Rules beyond that are reported as skipped | A check that could not run must not look like one that passed |
| **D-002** | active | Specs and reports serve people and coding agents alike: readable text in, compact JSON out | Both review the same change |
| **D-003** | active | A small language of our own, `.ui`, compiled to a JSON graph and Mermaid | States and transitions read more clearly than test code, and tools can plan from them |
| **D-004** | active | Four planners: `smart` (default), `all-paths`, `explicit`, `fuzz` | Full coverage with few restarts by default; others for smoke tests and exploration |
| **D-005** | amended | The whole plan runs once per viewport. Assertions retry, failed actions are results, and screenshots are taken on failure | It used to run once at desktop width and resize for measuring. That closed menus, left phone-only controls untested and photographed the wrong size (#30, #31, #32) |
| **D-006** | active | Verbs describe intent (`click\|tap`), one line can hold several triggers, and hooks cover the rest | One spec works across platforms |
| **D-007** | active | One repository with separate packages for the engine, Stateflow and each driver | Each is useful alone |
| **D-008** | amended | The JavaScript engine is the reference. Rust must return identical reports, checked on random layouts | They used to be compared on a few fixtures and disagreed on 88% of random audits (#25) |
| **D-009** | active | Every rule has a default severity, which `rules` can override. Certain defects are errors; rules that can only suspect one are warnings | A useful but uncertain check should inform without failing builds, and teams disagree on which rules those are (#41) |
