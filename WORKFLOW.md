# Autonomous Agentic Delivery & Decision-Propagation Workflow

This workflow is optimized purely for **autonomous AI agents** using **GitHub Milestones + Issues** (`skad0/spatial-check`) + in-repo **Decision Registry** ([docs/decisions/DECISIONS.md](docs/decisions/DECISIONS.md)). There are no standups, sprints, PR-review gates for internal work, or story points.

---

## 1. GitHub Primitives

### Milestones (Ordered Delivery Phases)
| Milestone | Focus |
|---|---|
| **M0: Harden spatial-check Oracle** | Fix geometry blind spots, unify recording format, remove hardcoded paths, enforce real Rust↔JS conformance. |
| **M1: Stateflow DSL, Planner & Web Driver MVP** | `.ui` parser, JSON `StateGraph` IR + Mermaid export, `smart`/`all-paths`/`explicit`/`fuzz` planners, capability-tiered `AppDriver`, Playwright/CDP Web driver, dual oracle, CLI & MCP. |
| **M2: Mobile Bridges (Android & iOS)** | Android UIAutomator2 adapter + optional Compose hook; iOS WDA/XCTest adapter + optional Swift `UIWindow` hook. |
| **M3: Desktop Bridges & Rust/WASM Core** | macOS AX / Windows UIA drivers + optional WASM compilation of `crates/spatial-check`. |

### Labels (Minimal, Machine-Parseable)
- **Execution state (mutually exclusive):**
  - `agent:ready` — Unblocked or ready to check dependencies and pick up.
  - `agent:in-progress` — Actively being implemented by an agent.
  - `agent:blocked-human` — Blocked on external/irreversible human input; skip and work on other `agent:ready` issues.
  - `agent:superseded` — Closed because a decision change replaced this delivery scope.
- **Issue type:**
  - `type:delivery` — Concrete code/test/doc delivery unit with executable acceptance criteria.
  - `type:decision` — Living Decision Registry / Architecture Decision Record (ADR) tracker.
- **Change signal:**
  - `decision:changed` — Applied when a decision was amended and downstream delivery issues were updated.
- **Area tags:** `area:oracle`, `area:dsl`, `area:planner`, `area:driver-web`, `area:driver-mobile`, `area:cli-mcp`, `area:rust-parity`.

---

## 2. Standard Delivery Issue Contract

Every `type:delivery` issue contains machine-readable dependency and decision headers so any agent can trace impact instantly:

```markdown
## Objective
<1-3 sentences>

## Depends On
- #N (or None)

## Governed By Decisions
- D-001, D-003

## Acceptance Criteria (Executable)
- [ ] <Exact command / test assertion that proves completion>

## Decision Changelog
- *(Updated automatically whenever a governing D-xxx decision changes)*
```

---

## 3. Continuous Autonomous Loop (Zero Human Blocking)

```mermaid
flowchart TD
  Start["1. Query lowest open Milestone<br/>for open `agent:ready` issues"]
  DepCheck{"All `Depends On`<br/>issues closed?"}
  Skip["Skip & pick next<br/>`agent:ready` issue"]
  Claim["2. Claim: swap `agent:ready`<br/>-> `agent:in-progress`"]
  Build["3. Implement + run<br/>executable checks"]
  DecChange{"Did reality force<br/>a decision change?"}
  Propagate["4. Run Decision-Change<br/>Propagation Protocol (§4)"]
  Blocked{"True external /<br/>irreversible blocker?"}
  MarkBlocked["Swap to `agent:blocked-human`<br/>comment exact unblock needed"]
  Ship["5. Commit (`Closes #N`), push,<br/>comment verification proof, close `#N`"]
  Next["6. Immediately pick next<br/>`agent:ready` issue"]

  Start --> DepCheck
  DepCheck -- No --> Skip --> Start
  DepCheck -- Yes --> Claim --> Build --> DecChange
  DecChange -- Yes --> Propagate --> Build
  DecChange -- No --> Blocked
  Blocked -- Yes --> MarkBlocked --> Next
  Blocked -- No --> Ship --> Next
```

### Concrete `gh` Commands for Agents

```sh
# 1. Inspect unblocked ready issues (automatically resolves Depends On graph!)
node scripts/agent-queue.mjs
node scripts/agent-queue.mjs --json

# 1b. Trace all open delivery issues affected by a decision change
node scripts/agent-queue.mjs --decision D-003

# 2. Claim an issue
gh issue edit <N> --remove-label "agent:ready" --add-label "agent:in-progress"

# 2b. A change users must react to: mark the commit `type(scope)!:` and say what to do in a
#     `BREAKING CHANGE: ...` footer. The release script puts it at the top of the changelog.

# 3. Complete an issue (after tests pass & git push)
gh issue comment <N> --body "Verified: <commands + pass counts>. Commit: <sha>."
gh issue edit <N> --remove-label "agent:in-progress"
gh issue close <N>

# 4. If externally blocked (NEVER stop the whole run — move to next ready issue!)
gh issue edit <N> --remove-label "agent:in-progress" --add-label "agent:blocked-human"
gh issue comment <N> --body "BLOCKED (external): <what is needed to unblock>. Continuing with other ready issues."
```

---

## 4. Decision-Change Propagation Protocol (Updating Delivery on the Go)

As implementation uncovers edge cases, platform constraints, or simpler designs, decisions **will** evolve. Agents handle this **autonomously in 4 steps** so specs, code, and remaining GitHub issues never drift out of sync:

1. **Amend in Repo (`docs/decisions/DECISIONS.md` + `DESIGN_SPEC.md`):**
   - Update the `D-xxx` entry's `Status` (`active` → `amended` or `superseded by D-yyy`), record the **Before → After** change and concrete code/test evidence, and update the corresponding section in [DESIGN_SPEC.md](DESIGN_SPEC.md).
2. **Log on the GitHub Decision Issue (`type:decision`):**
   - Comment on the Decision Tracker issue with `DECISION AMENDED [D-xxx]: <old> -> <new> | Evidence: <why> | Cascaded to: #A, #B`.
   - Ensure label `decision:changed` is applied.
3. **Cascade to Every Open Impacted Delivery Issue:**
   - Find every open issue referencing `D-xxx`:
     ```sh
     gh issue list --state open --search "D-003" --json number,title
     ```
   - For each impacted open issue:
     - **Scope tweak:** Edit the issue body (`gh issue edit <M> --body ...`) to update Acceptance Criteria and append a line under `## Decision Changelog`, plus post a short comment linking the amended decision.
     - **Scope invalidated:** Label `agent:superseded`, close with explanation, and immediately create the replacement `agent:ready` issue in the same Milestone.
     - **New work discovered:** Create a new `agent:ready` issue in the appropriate Milestone and wire `Depends On` on any downstream issue.
4. **Update `docs/decisions/DECISIONS.md` issue links**, commit the spec + decision update, push, and **keep executing**!

---

## 5. Autonomy Boundary (When to Decide vs. When to Escalate)

| Change Type | Agent Action |
|---|---|
| Internal API/AST/IR shapes, parser grammar edge cases, algorithm choices, threshold tuning, module layout, test fixtures, CLI flags, bug fixes | **Decide autonomously.** Amend `D-xxx`, cascade to open issues, keep shipping. |
| Discovering a platform bridge nuance (e.g., Android UIAutomator field quirk, Shadow DOM edge case) | **Decide autonomously.** Update capability tier / driver contract, cascade to open issues, keep shipping. |
| Irreversible external actions (publishing to npm/crates.io, deleting public repos, spending money, adding paid third-party SaaS) | **Escalate:** Label `agent:blocked-human` with clear options; continue other `agent:ready` issues. |
| Missing local credentials / hardware (e.g., no Android emulator / Xcode Simulator / Playwright browser binary in current container) | **Do not stall:** Complete all unit/fixture/contract work first; split hardware E2E verification into a dedicated `agent:blocked-human` follow-up issue and continue everything else. |
