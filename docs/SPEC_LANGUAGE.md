# Stateflow `.ui` Spec Language Reference

Concise reference for `.ui` declarative state specs compiled by `@spatial-check/stateflow` into `StateGraphIR` (`irVersion: 1`) and Mermaid `stateDiagram-v2`.

---

## Minimal Example

```text
app Checkout @ 1280, 768, 390
base "http://127.0.0.1:3000"

always:
  layout: strict
  tap >= 24px
  forbid /comp-[a-z0-9-]+|\{\{[^}]+\}\}/i

alias confirm = click | tap | press Enter

state Idle (open "/checkout.html"):
  see "Order summary", button "Pay now"
  not see "Something went wrong"
  -> click|tap "Actions"                              => MenuOpen
  -> fill "Promo code" = "SAVE20" then confirm "Apply" => PromoApplied

state MenuOpen:
  see menu ["Edit invoice", "Delete"]
  keep: alignment, gaps
  -> press Escape | click outside                     => Idle

state PromoApplied:
  see "20% discount applied"
  capture screenshot

flow promo_smoke:
  Idle -> PromoApplied
```

---

## Top-Level Declarations

| Syntax | Purpose |
|---|---|
| `app <Name> [@ w1, w2, ...]` | Spec name and CSS-pixel/dp/pt viewports (default: `1280, 390`). On web and desktop the whole plan runs once per width, so actions and `see` are checked at that size too. |
| `base "<url>"` | Base URL or mobile deep-link prefix prepended to relative `open` paths. |
| `import "<path>"` | Merge `alias`, `setup`, and `always` rules from another `.ui` file (cycle-safe). A local `layout:` overrides the imported one; imported states are not merged. |
| `always:` *(block or inline)* | Global invariants checked at **every** visited state & viewport. All six layout rules stay on unless a `layout:` or `no-*` clause narrows them. |
| `alias <name> = <trigger>` | Reusable verb or multi-trigger alias (e.g. `click \| tap`, `click \| tap \| press Enter`). |
| `setup <Name>:` | Reusable action/hook sequence invoked via `use <Name>`. |
| `state <Name> [(<entry>)]:` | UI state with assertions, layout/diff overrides, and outgoing transitions. |
| `flow <name>:` | Named explicit state chain (`A -> B -> C`) for `--strategy explicit`. |

Comments start with `#`. Indentation defines block scope (2 spaces recommended).

---

## State Statements

| Statement | Meaning |
|---|---|
| `entry: use <Setup>` or `entry: <actions>` | Runs on reset into this entry state. Shorthand: `state Idle (open "/"):`. The web driver starts every run without cookies or storage when it launches the browser itself; an injected `page` keeps its session unless `isolate: true`. |
| `see <targets>` / `not see <targets>` | Semantic/ARIA visibility assertions (comma-separated). Re-checked until they hold or `--assert-timeout` (default 3 s) passes. |
| `keep: <rules>` | Transition `diff()` rules checked against the previous state. |
| `capture screenshot ["label"]` | Opt-in PNG capture (otherwise screenshots are taken **only on failure** or `--screenshots`). |
| `layout:` / `tap >=` / `forbid` | Per-state invariant overrides. |
| `-> <trigger> => <TargetState>` | Outgoing transition edge(s). |

### Target Selectors (used in `see`, `not see`, and actions)
- **Plain text:** `"Order summary"` — matches visible text (in the page, open shadow roots, and same-origin iframes), label, placeholder, or accessible name.
- **Role + name:** `button "Pay now"`, `dialog "Delete?"`, `heading "Billing"`, `link "Docs"`, `textbox "Email"`, `menuitem "Delete"`, `tab "Billing"`. Names come from `aria-labelledby`, `aria-label`, `<label>`, or content; `textbox` also matches search and number inputs.
- **Container role + items:** `menu ["Edit", "Delete"]`, `list ["Item 1", "Item 2"]` — asserts that one visible container with that role holds every listed item.
- Unknown roles and unquoted `see` text are syntax errors, so a typo cannot silently pass a `not see`.
- **Backdrop:** `outside` — clicks/taps outside open menus/dialogs (`(2, 2)`).

---

## Multi-Trigger & Alias Syntax (One Line → Multi-Input)

1. **Inline verb combo (`click|tap "Actions"`):**
   - Automatically maps to `click` on Web/Desktop and `tap` on Android/iOS.
   - Pass `--expand-aliases` to expand into separate `click` and `tap` transition edges.
2. **Trigger disjunction (`press Escape | click outside => Idle`):**
   - Spaced `|` splits one line into **multiple transition edges** — `smart` planning exercises every branch (e.g., keyboard Escape *and* backdrop click).
3. **Named aliases:**
   - Pure verb alias: `alias activate = click | tap` → `activate "Details"` resolves to `click|tap "Details"`.
   - Mixed alias: `alias confirm = click | tap | press Enter` → `confirm "Apply"` expands to `click "Apply"`, `tap "Apply"`, and `press Enter`.
4. **Chained steps:** `fill "Email" = "a@b.com" then click|tap "Submit" => Done`.
5. **Companion hooks:** `do seedCart(items: 2)` invokes `hooks.seedCart({ items: 2 }, ctx)` from `--hooks ./file.mjs`, keeping `.ui` specs platform-agnostic.

---

## Built-In Action Verbs

The web driver supports every verb. Desktop supports `open`, `click`, `tap`, `fill`, `hover`, `press` and `wait`; Android has no `select`; iOS has no `select` or `clear`. A verb the driver lacks fails with `ACTION_FAILED`.

An action that cannot be performed within `--action-timeout` (default 10 s) fails its target state with `ACTION_FAILED`. The run ends there; `smart` then re-plans so transitions that do not depend on that action are still tested. Coverage counts only states and transitions that were actually reached.

| Verb | Syntax | Notes |
|---|---|---|
| `open` | `open "/checkout"` | Navigates URL (Web) or opens deep link (`am start` / `simctl openurl`). |
| `click` / `double-click` | `click "Save"` | Pointer click (auto-falls back to `tap` on mobile). |
| `tap` | `tap "Save"` | Touch tap (auto-falls back to `click` on non-touch desktop contexts). |
| `fill` / `clear` | `fill "Promo" = "SAVE20"` | Resolves label/placeholder/textbox, enters or clears text. |
| `select` | `select "Country" = "CA"` | Selects option in dropdown/combobox. |
| `press` | `press Escape` / `press Enter` | Keyboard key press / Android keyevent / iOS key. |
| `hover` | `hover "Info"` | Pointer hover. Does nothing on Android and iOS, which have no hover. |
| `swipe` | `swipe left on "Carousel"` | Directional drag (`left`/`right`/`up`/`down`). |
| `scroll` | `scroll down` / `scroll to "Footer"` | Viewport scroll or scroll element into view. |
| `wait` | `wait "Loaded"` / `wait 300ms` / `wait 2s` | Waits for visible target or fixed duration. |
| `do` / `use` | `do seed(n: 1)` / `use LoggedIn` | Runs companion hook or reusable `setup` block. |

---

## Invariant & Regression Rules

### `always:` / `layout:` Rules (Single-State Geometry)
- `strict` / `all` — enables all 6 core layout rules below.
- `no-overflow` (`HORIZONTAL_OVERFLOW`), `no-overlap` (`UNINTENDED_OVERLAP`), `no-clip` (`CONTAINER_CLIP` *(Tier 2)*), `no-popover-clip` (`POPOVER_CLIP`), `symmetric-peers` (`PEER_ASYMMETRY`), `no-grid-crush` (`GRID_ROW_CRUSH` *(web only)*).
- `tap >= 24px` (`TARGET_TOO_SMALL`) — minimum interactive hit-target size.
- `forbid /regex/flags` or `forbid "literal"` (`FORBIDDEN_TEXT`) — catches leaked IDs or template tokens.

### `keep:` Rules (Transition `diff()`)
- `alignment` (`ALIGNMENT_DRIFT`), `gaps` (`GAP_COLLAPSE`), `overlap` (`OVERLAP`), `clip` (`CONTAINER_CLIP`), `overflow` (`BREAKPOINT_OVERFLOW`), `peers` (`PEER_ASYMMETRY`), `grid` (`GRID_ROW_CRUSH`), or `all`.

*(On `tier1-bounds` drivers like black-box Android/iOS/Desktop, Tier-2-only rules, including those named in `keep:`, report `skipped` instead of false-passing.)*

---

## CLI & MCP Quick Reference

Install once in your project (`npm install -D @spatial-check/stateflow @spatial-check/driver-web playwright`), then run:

```sh
# Validate spec syntax & reachability
npx stateflow validate examples/specs/checkout.ui

# Export Mermaid diagram, JSON IR, or generated plan
npx stateflow graph examples/specs/checkout.ui --mermaid
npx stateflow graph examples/specs/checkout.ui --plan --strategy smart

# Run against a live app (strategies: smart | all-paths | explicit | fuzz) + optional CI reporters
npx stateflow run examples/specs/checkout.ui --base-url http://localhost:3000 --compact
npx stateflow run examples/specs/checkout.ui --fuzz 20 --seed 42 --record ./rec --html report.html --junit junit.xml --sarif results.sarif

# Replay SHA-256 recording offline (no browser, <200ms)
npx stateflow replay ./rec --html replay.html --junit replay.xml --sarif replay.sarif

# Start stdio MCP server for AI coding agents (stateflow_validate, stateflow_graph, stateflow_run)
npx stateflow mcp
```
