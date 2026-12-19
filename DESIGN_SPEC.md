# Stateflow UI Verification Framework — Architecture & DSL Specification

> **Status:** Draft v0.1 (Pre-Implementation Blueprint)  
> **Workspace:** Layered on top of `spatial-check` in this monorepo  
> **Goal:** A fast, human-readable, declarative state-based testing framework for **any app** (Web, Electron/Tauri, Android, iOS, Desktop) with automatic test generation and zero-flake visual verification.

---

## 1. Design Decisions (Locked In)

| Dimension | Decision |
|---|---|
| **Platform & Bridges** | Platform-agnostic core + capability-tiered Driver Adapter contract from day 1. Ship Web/Electron (CDP) first; add Android (ADB/UIAutomator) + iOS (WDA/Swift debug hook) + Desktop next without changing specs. |
| **Authors & Consumers** | Built for **both engineers and AI coding agents** — readable like a product spec in PRs, unambiguous AST for LLMs to generate and self-verify in tight loops. |
| **Spec Format** | Custom **"Stateflow" DSL (`.ui`)** compiling to a canonical **JSON StateGraph IR** + automatic **Mermaid** diagram export. |
| **Test Planning** | **Smart All-Transitions Coverage** by default (follows return edges to minimize reloads), plus opt-in `--strategy all-paths`, `--strategy explicit`, and `--fuzz N` (with minimal reproducer shrinking). |
| **Verification Oracle** | **Dual fast oracle** at every reached state: Geometry invariants (`spatial-check`) + Semantic/ARIA state assertions + transition regression `diff()`. Screenshots captured **only on failure** or explicit opt-in (`capture screenshot` / `--screenshots`). |
| **Actions & Expressiveness** | Rich built-in semantic verbs (`open`, `click`, `tap`, `fill`, `clear`, `select`, `press`, `hover`, `swipe`, `scroll`, `wait`), **multi-trigger & alias combinations in one sentence** (`click\|tap`, `click "X" \| press Enter`), reusable `setup`/`macro` blocks, and a clean companion `hooks` escape hatch (`do seedCart()`). |
| **Repo Structure** | Layered monorepo: harden `packages/spatial-check` as the pure geometry oracle, and build the Stateflow DSL, Planner, Driver Contract, and Runner cleanly on top. |

---

## 2. Layered Architecture

```mermaid
flowchart TD
  subgraph Layer1["Layer 1: Authoring (.ui Stateflow DSL)"]
    DSL["checkout.ui<br/>(States, Multi-Triggers, Invariants, Explicit Flows)"]
    Hooks["checkout.hooks.mjs (optional)<br/>(Custom setup/seed escapes)"]
  end

  subgraph Layer2["Layer 2: Compiler &amp; Canonical IR"]
    Parser["Stateflow Parser (~250 LOC)"]
    IR["StateGraph IR (JSON)<br/>+ Mermaid Export"]
    Parser --> IR
  end

  subgraph Layer3["Layer 3: Planner &amp; Path Generator"]
    Smart["smart (default)<br/>All-transitions + return-edge reuse"]
    AllPaths["all-paths<br/>All simple acyclic paths"]
    Explicit["explicit<br/>Named linear journeys"]
    Fuzz["fuzz N<br/>Random state walk + shrinking"]
  end

  subgraph Layer4["Layer 4: Platform-Agnostic Driver Contract"]
    Web["Web / Electron Driver<br/>(Playwright + CDP)"]
    Android["Android Driver<br/>(ADB UIAutomator + optional Compose hook)"]
    iOS["iOS Driver<br/>(WDA/XCTest + optional Swift UIWindow hook)"]
    Desktop["Desktop Driver<br/>(macOS AX / Windows UIA)"]
  end

  subgraph Layer5["Layer 5: Dual Fast Oracle &amp; Artifacts"]
    Geom["spatial-check Geometry Engine<br/>(capability-tiered rules + diff)"]
    Sem["Semantic / ARIA Assertion Engine<br/>(see / not see / roles / count)"]
    Shot["Failure / Opt-in Screenshots"]
    Rec["SHA-256 Offline Recordings<br/>+ Compact Agent/CLI/MCP Reports"]
  end

  DSL --> Parser
  IR --> Smart & AllPaths & Explicit & Fuzz
  Smart & AllPaths & Explicit & Fuzz --> Layer4
  Hooks -.-> Layer4
  Layer4 --> Geom & Sem & Shot
  Geom & Sem & Shot --> Rec
```

---

## 3. The Stateflow DSL (`.ui`) Specification

### 3.1 Full Annotated Example

```text
app Checkout @ 1280, 768, 390
base "http://localhost:3000"

# Global visual + content invariants checked at EVERY visited state & viewport
always:
  layout: no-overflow, no-overlap, no-clip, no-popover-clip, symmetric-peers, no-grid-crush
  tap >= 24px
  forbid /comp-[a-z0-9-]+|\{\{[^}]+\}\}/i

# Reusable input aliases (expand cleanly across platforms or multi-input testing)
alias activate = click | tap
alias confirm  = click | tap | press Enter

# Reusable setup sequence (can mix UI actions and named hooks)
setup LoggedIn:
  do seedCart(items: 2)
  open "/checkout"
  wait "Order summary"

state Idle:
  entry: use LoggedIn
  see "Order summary", button "Pay now"
  not see "Something went wrong"
  -> click|tap "Actions"               => MenuOpen
  -> activate "Expand details"         => DetailsOpen
  -> fill "Promo code" = "SAVE20" then confirm "Apply" => PromoApplied

state MenuOpen:
  see menu ["Edit invoice", "Duplicate", "Delete"]
  keep: alignment, gaps
  -> press Escape | click outside      => Idle
  -> click|tap "Delete"                => ConfirmDelete

state ConfirmDelete:
  see dialog "Delete invoice?", button "Confirm"
  capture screenshot                   # Explicit opt-in screenshot for this critical state
  -> click|tap "Cancel"                => Idle

state DetailsOpen:
  see "Shipping breakdown"
  keep: alignment
  -> click|tap "Actions"               => DetailsAndMenu
  -> click|tap "Collapse details"      => Idle

state DetailsAndMenu:
  see "Shipping breakdown", menu ["Edit invoice", "Delete"]
  -> press Escape                      => DetailsOpen

state PromoApplied:
  see "20% discount applied"
  keep: alignment, gaps

# Optional explicit named journeys (run with --strategy explicit or alongside graph)
flow happy_promo:
  Idle -> PromoApplied -> DetailsOpen
```

### 3.2 How Multi-Trigger & Alias Combinations Work (1 Sentence → Multi-Input Verification)

This is a signature feature of `.ui` for cross-platform and accessibility testing:

1. **Inline verb combinations (`click|tap "Actions"`):**
   - On a **hybrid / multi-input driver** (e.g. Web with desktop viewport `1280` + mobile touch viewport `390`), `click|tap` automatically chooses the right input per viewport (`click` on desktop, `tap` on touch/mobile) — OR with `--expand-aliases`, generates **two transition variants** so both pointer click and touch tap are verified!
   - On **native mobile** (iOS/Android), `click|tap` resolves to `tap` seamlessly without failing because "click" isn't a touch verb.
2. **Compound trigger disjunctions (`press Escape | click outside => Idle` or `click "Save" | press Enter => Saved`):**
   - Declares multiple valid ways a user can fire the same state transition in **one sentence**.
   - In `smart` mode, the planner exercises **each trigger variant** as its own transition edge (`MenuOpen --[press Escape]--> Idle` AND `MenuOpen --[click outside]--> Idle`) so keyboard accessibility and pointer UX are both guaranteed.
3. **Named aliases (`alias confirm = click | tap | press Enter`):**
   - Reusable across states and shared across specs via `import "./common.ui"`.
4. **Chained compound steps (`fill "Email" = "a@b.com" then click|tap "Submit" => Done`):**
   - Keeps multi-action transitions readable in one line without inventing throwaway intermediate states (while still running auto-settle between sub-steps).

### 3.3 Core Action Verbs (Platform-Agnostic)

| Verb | Syntax | Web / Electron | Android (UIAutomator) | iOS (WDA/XCTest) |
|---|---|---|---|---|
| `open` | `open "/checkout"` or `open "myapp://checkout"` | `page.goto()` | `adb shell am start -d` | `xcrun simctl openurl` |
| `click` | `click "Pay now"` / `click button "Save"` | `locator.click()` | `tap` (fallback) | `tap` (fallback) |
| `tap` | `tap "Pay now"` | `locator.tap()` / `click()` | `uiObject.click()` | `element.tap()` |
| `fill` | `fill "Email" = "a@b.com"` | `locator.fill()` | `setText()` | `typeText()` |
| `clear` | `clear "Email"` | `locator.clear()` | `clearTextField()` | clear + delete |
| `select` | `select "Country" = "Canada"` | `selectOption()` | tap + select item | picker/wheel adjust |
| `press` | `press Escape` / `press Meta+K` | `keyboard.press()` | `adb input keyevent` | `pressKey` / `typeText` |
| `hover` | `hover "Info icon"` | `locator.hover()` | *(skipped / capability-gated)* | *(skipped / capability-gated)* |
| `swipe` | `swipe left on "Carousel"` | touch drag / wheel | `swipe()` gesture | `dragFromDuration` |
| `scroll` | `scroll down` / `scroll to "Footer"` | `scrollIntoViewIfNeeded()` | `UiScrollable` | `scrollToVisible` |
| `wait` | `wait "Order summary"` / `wait 300ms` | `waitFor({ state: 'visible' })` | poll accessibility tree | poll `XCUIElement` |
| `do` | `do seedCart(items: 2)` | Companion `hooks.mjs` fn | Companion `hooks.mjs` fn | Companion `hooks.mjs` fn |

### 3.4 Concise EBNF Grammar

```ebnf
spec         = header { top_decl } ;
header       = "app" IDENT [ "@" viewport_list ] NEWLINE ;
viewport_list= NUMBER { "," NUMBER } ;

top_decl     = base_decl | import_decl | always_block | alias_decl | setup_block | state_block | flow_block ;
base_decl    = "base" STRING NEWLINE ;
import_decl  = "import" STRING NEWLINE ;
alias_decl   = "alias" IDENT "=" trigger_expr NEWLINE ;

always_block = "always" ":" NEWLINE INDENT { invariant_line } DEDENT ;
setup_block  = "setup" IDENT ":" NEWLINE INDENT { action_step NEWLINE } DEDENT ;

state_block  = "state" IDENT [ "(" action_step ")" ] ":" NEWLINE INDENT { state_stmt } DEDENT ;
state_stmt   = entry_stmt | see_stmt | keep_stmt | capture_stmt | invariant_line | transition ;

entry_stmt   = "entry" ":" ( "use" IDENT | action_step ) NEWLINE ;
see_stmt     = [ "not" ] "see" target_list NEWLINE ;
keep_stmt    = "keep" ":" IDENT { "," IDENT } NEWLINE ;
capture_stmt = "capture" "screenshot" [ STRING ] NEWLINE ;

transition   = "->" trigger_expr "=>" IDENT NEWLINE ;
trigger_expr = action_chain { "|" action_chain } ;
action_chain = action_step { "then" action_step } ;
action_step  = verb_combo [ target ] [ "=" value ]
             | "do" IDENT "(" [ arg_list ] ")"
             | "use" IDENT ;
verb_combo   = IDENT { "|" IDENT } ;

flow_block   = "flow" IDENT ":" NEWLINE INDENT IDENT { "->" IDENT } NEWLINE DEDENT ;
```

### 3.5 Canonical JSON `StateGraph` IR

The `.ui` parser is a pure function `parseStateflow(source: string) -> StateGraphIR` with zero runtime dependencies. Every downstream component (planner, Mermaid exporter, MCP server, Rust/WASM port) consumes ONLY this IR:

```json
{
  "irVersion": 1,
  "app": "Checkout",
  "baseUrl": "http://localhost:3000",
  "viewports": [1280, 768, 390],
  "always": {
    "layoutRules": ["HORIZONTAL_OVERFLOW", "UNINTENDED_OVERLAP", "CONTAINER_CLIP", "POPOVER_CLIP", "PEER_ASYMMETRY", "GRID_ROW_CRUSH"],
    "minTargetPx": 24,
    "forbiddenText": ["comp-[a-z0-9-]+|\\{\\{[^}]+\\}\\}"]
  },
  "states": {
    "Idle": {
      "entry": [{ "kind": "use", "setup": "LoggedIn" }],
      "assertions": [
        { "kind": "see", "negated": false, "target": { "text": "Order summary" } },
        { "kind": "see", "negated": false, "target": { "role": "button", "name": "Pay now" } }
      ],
      "diffRules": [],
      "captureScreenshot": false
    }
  },
  "transitions": [
    {
      "id": "Idle->MenuOpen#0",
      "from": "Idle",
      "to": "MenuOpen",
      "variant": "click|tap",
      "steps": [{ "verbs": ["click", "tap"], "target": { "text": "Actions" } }]
    }
  ],
  "flows": [
    { "name": "happy_promo", "states": ["Idle", "PromoApplied", "DetailsOpen"] }
  ]
}
```

---

## 4. Platform-Agnostic Driver Contract & Cross-Platform Bridge Verification

### 4.1 Capability-Tiered Driver Interface

To guarantee that **Web, Electron, Android, iOS, and Desktop** all plug into the same engine without fake promises or silent false positives, every driver declares explicit **`capabilities`**:

```ts
export interface DriverCapabilities {
  platform: 'web' | 'electron' | 'android' | 'ios' | 'macos' | 'windows';
  supportsViewportResize: boolean;       // true on Web/Electron/Desktop; false on fixed mobile device (uses device screen)
  supportsHover: boolean;                // true on pointer platforms; false on mobile
  supportsTouchTap: boolean;             // true on mobile & Chromium touch emulation
  geometryTier: 'tier1-bounds' | 'tier2-full-layout';
  /**
   * Rules this driver can reliably observe:
   * - Tier 1 (all platforms, black-box): HORIZONTAL_OVERFLOW, UNINTENDED_OVERLAP,
   *   POPOVER_CLIP (screen edge), PEER_ASYMMETRY, TARGET_TOO_SMALL, FORBIDDEN_TEXT,
   *   OVERLAP, GAP_COLLAPSE, ALIGNMENT_DRIFT, BREAKPOINT_OVERFLOW
   * - Tier 2 (Web/Electron CDP or optional mobile in-app hook): adds CONTAINER_CLIP
   *   (scroll vs client / overflow:hidden), ancestor POPOVER_CLIP, GRID_ROW_CRUSH
   */
  supportedAuditRules: AuditFindingKind[];
}

export interface AppDriver {
  readonly capabilities: DriverCapabilities;
  start(): Promise<void>;
  stop(): Promise<void>;
  reset(entryUrlOrDeepLink?: string): Promise<void>;
  perform(step: ActionStep, hooks?: HookRegistry): Promise<void>;
  observeSemantics(): Promise<SemanticNode[]>;
  observeGeometry(viewports?: ViewportSpec[]): Promise<SpatialSnapshot[]>;
  screenshot(outPath: string): Promise<string>;
}
```

When a rule requires Tier 2 (e.g., `GRID_ROW_CRUSH` on a black-box Android driver), the runner reports it explicitly as **`skipped (unsupported by driver tier)`** instead of silently pretending it passed!

---

### 4.2 Concrete Bridge Feasibility & Field-by-Field Mapping

Below is the verified mapping proving how each target platform produces canonical `SpatialSnapshot` + `SemanticNode` data:

#### Bridge 1: Web & Electron / Tauri (Phase 1 — Ship First)
- **Transport:** Playwright `Page` / CDP `Emulation.setDeviceMetricsOverride` (or `playwright._electron.launch()` / `chromium.connectOverCDP()` for Electron & Tauri/WebView2).
- **Geometry:** Upgraded `probe.mjs` (adds recursive `shadowRoot` + same-origin `iframe` traversal, `overflow-y` scroll-exemption awareness, and `>80 char` text matching for `FORBIDDEN_TEXT`).
- **Semantics:** Playwright `locator.getByRole()` / `getByText()` + `page.ariaSnapshot()`.
- **Tier:** `tier2-full-layout` (100% of rules).
- **Latency:** ~20–40 ms per viewport (CDP resize + layout settle + DOM probe); ~1 ms geometry audit.

#### Bridge 2: Android — Native / React Native / Flutter (Phase 2)
- **Black-box Transport (zero app code changes):**
  - `adb exec-out uiautomator dump /dev/tty` (or persistent on-device Appium UIAutomator2 / Maestro gRPC server for ~80–150 ms snapshots instead of ~400 ms per `adb` spawn).
  - Actions via UIAutomator2 server (`click`, `setText`, `swipe`, `pressKeyCode`).
- **Exact XML → `SpatialSnapshot` mapping:**
  ```xml
  <!-- Real Android UIAutomator XML node -->
  <node index="0" text="Pay now" resource-id="com.app:id/pay_btn"
        class="android.widget.Button" content-desc="Pay now"
        clickable="true" scrollable="false" bounds="[48,1620][1032,1764]" />
  ```
  - `rect`: parse `bounds="[x1,y1][x2,y2]"` ÷ `displayDensity` (dp, matching CSS px!).
  - `viewportWidthPx` / `viewportHeightPx`: `adb shell wm size` & `wm density` → screen width/height in dp.
  - `id`: `resource-id` → fallback `content-desc` → fallback structural class path.
  - `parentId`: XML parent node's mapped `id`.
  - `isInteractive`: `clickable="true" || checkable="true" || focusable="true"`.
  - `isPopover`: window type / class contains `PopupWindow`, `Dialog`, `AlertDialog`, `MenuPopup`, `BottomSheet`.
  - `isFloating`: `isPopover` or separate Android `Window` layer above base activity.
  - `textSnippet`: `text || content-desc`.
  - `isLeaf`: XML element has 0 visible child `<node>`s.
- **Tier:** `tier1-bounds` out of the box (9 of 11 core rules work cleanly!).
- **Optional Tier 2 Upgrade (White-box Debug Hook):** A ~120-line Kotlin/Compose debug broadcast receiver or localhost HTTP endpoint inside debug builds that reads `TextView.layout.getEllipsisCount()` (true text truncation!), `ViewGroup.clipChildren`, and `ScrollView` content bounds → upgrades Android to full `tier2-full-layout`.

#### Bridge 3: iOS — UIKit / SwiftUI / React Native / Flutter (Phase 2)
- **Black-box Transport (Simulator & debug builds on macOS with Xcode):**
  - WebDriverAgent (WDA) HTTP API (`/source?format=json` for `XCUIElementSnapshot` tree, `/wda/touch/perform`, `/element/:id/click`, `/element/:id/value`) — same battle-tested approach used by Appium and Maestro.
- **Exact `XCUIElementSnapshot` → `SpatialSnapshot` mapping:**
  ```json
  {
    "type": "XCUIElementTypeButton",
    "name": "pay_btn",
    "label": "Pay now",
    "rect": { "x": 16, "y": 720, "width": 358, "height": 48 },
    "isEnabled": true,
    "isVisible": true,
    "isHittable": true,
    "children": []
  }
  ```
  - `rect`: `rect` is ALREADY in logical iOS points (`pt`, 1:1 equivalent to CSS `px`!).
  - `id`: `name` (accessibilityIdentifier) → fallback `type + index` path.
  - `role`: map `XCUIElementTypeButton` → `button`, `StaticText` → `text`, `TextField` → `textbox`, `Sheet`/`Alert`/`Popover` → `dialog` (`isPopover: true`).
  - `isInteractive`: `isHittable && isEnabled` on interactive types.
  - `textSnippet`: `value || label`.
- **Tier:** `tier1-bounds` out of the box.
- **Optional Tier 2 Upgrade (White-box Swift Debug Hook):** A ~120-line `#if DEBUG` Swift package listening on localhost inside the Simulator app that walks `UIApplication.shared.connectedScenes` → `UIWindow` hierarchy and reads `view.clipsToBounds`, `scrollView.contentSize`, and `label.sizeThatFits(maxSize)` vs `label.bounds.size` → exact clipped-text & container-clip detection (`tier2-full-layout`) in **< 5 ms**!

#### Bridge 4: Native Desktop — macOS & Windows (Phase 3)
- **macOS:** Accessibility API (`AXUIElementCopyAttributeValue` for `AXPosition`, `AXSize`, `AXRole`, `AXTitle`, `AXIdentifier`, `AXChildren`, `AXPress` via a small Swift/Rust helper binary).
- **Windows:** UI Automation (`IUIAutomationElement`: `CurrentBoundingRectangle`, `CurrentControlType`, `CurrentAutomationId`, `CurrentName`, `InvokePattern`).
- **Tier:** `tier1-bounds` (note Electron/Tauri apps use Bridge 1 via CDP for full `tier2-full-layout`!).

---

## 5. Planner & Execution Strategies

Given a compiled `StateGraphIR`:

1. **`smart` (Default — Fast All-Transitions Coverage):**
   - Models the spec as a directed multigraph where each trigger variant (e.g., `click`, `tap`, `press Escape`, `click outside`) is its own directed edge.
   - Starts from entry state(s) and greedily follows unvisited outgoing edges; when at a state with no unvisited outgoing edges, computes the shortest path via existing transitions to the nearest state with unvisited edges (preferring live return transitions over full app reloads!).
   - Only calls `driver.reset()` when no live path exists to remaining unvisited transitions.
   - Verifies every state on first visit AND verifies transition `diff()` on every edge.
2. **`all-paths` (`--strategy all-paths`):**
   - Enumerates all simple (cycle-free) paths from entry state(s) up to a configurable `--max-depth` (default `12`) and executes each from a clean `driver.reset()`.
3. **`explicit` (`--strategy explicit`):**
   - Executes only named `flow` blocks defined in the `.ui` file (e.g., `flow happy_promo: Idle -> PromoApplied -> DetailsOpen`).
4. **`fuzz` (`--fuzz N`, optional `--seed S`):**
   - Runs a deterministic seeded random walk of `N` steps across valid outgoing transitions (randomly varying viewports where supported).
   - **Automatic Shrinking:** On any semantic or geometry failure, replays prefixes and deletes cycle sub-loops (delta-debugging on the transition trace) to emit the **minimal failing sequence** + saves a replayable SHA-256 recording and failure screenshot!

---

## 6. Hardening `spatial-check` (Closing Gaps Found in `ANALYSIS.md`)

Before layering the Stateflow runner on top, we will fix the core defects we uncovered in `spatial-check`:

1. **Detect non-leaf sibling container overlaps:** Extend overlap checking so overlapping sibling cards/sections (e.g. two `<article class="card">` siblings) are caught, not just leaf text nodes.
2. **Fix JS `GRID_ROW_CRUSH` false positives:** Exempt `overflow-y: auto|scroll` cells (matching Rust) and distinguish explicit CSS `grid-template-rows` px tracks from browser-resolved `auto` tracks where possible.
3. **Fix DOM probe blind spots:**
   - Traverse open `el.shadowRoot` and same-origin `<iframe>` documents.
   - Increase/remove the 80-char truncation when `forbiddenText` patterns are active (or run `forbiddenText` checks against full text during capture/audit).
4. **Fix JS `diff()` worsening-defect blind spot:** Flag pre-existing clips/overflows/crushes/asymmetry if they get worse by `>= noiseFloorPx` (matching Rust).
5. **Unify recordings & fix packaging:**
   - Align JS & Rust recording manifests (`journey.json` + blob naming + atomic writes in JS).
   - Remove hardcoded `/Users/antonkr/...` fallback paths from `packages/spatial-check/src/playwright.mjs`.
   - Expand `parity.test.mjs` into a real conformance suite covering defaults, option names, metrics, and edge cases, and include it in `npm test`.
   - Add `spatial-check capture` & `spatial-check record` CLI subcommands.

---

## 7. Proposed Monorepo Layout & Phased Build Plan

### Target Monorepo Structure
```text
spatial-check/
├── crates/spatial-check/          # Rust pure geometry engine (conformance-synced)
├── packages/
│   ├── spatial-check/             # Hardened pure geometry oracle + DOM probe + recordings
│   ├── stateflow/                 # NEW: .ui DSL parser, StateGraph IR, Mermaid exporter,
│   │                              #      Planners (smart/all-paths/explicit/fuzz), Runner, CLI, MCP
│   └── drivers/
│       ├── driver-web/            # Playwright + CDP driver (Web, Electron, Tauri)
│       ├── driver-android/        # Phase 2: ADB UIAutomator2 + optional Compose debug hook
│       └── driver-ios/            # Phase 2: WDA/XCTest + optional Swift UIWindow debug hook
└── examples/
    ├── scenes/                    # Existing HTML bug scenes + new multi-state app scenes
    └── specs/                     # Example .ui specs (checkout.ui, journey.ui)
```

### Phased Roadmap

- **Phase 0 — Harden `spatial-check` Oracle (1–2 sessions):**
  Fix non-leaf overlap, scrollable grid crush, Shadow DOM traversal, worsening-defect `diff()`, hardcoded Playwright paths, and Rust↔JS conformance tests.
- **Phase 1 — Stateflow Core + Web/Electron Driver MVP (2–3 sessions):**
  1. `.ui` parser (`parseStateflow`) with multi-trigger/alias expansion + JSON StateGraph IR + Mermaid export.
  2. Graph planners (`smart`, `all-paths`, `explicit`, seeded `fuzz` with cycle/prefix shrinking).
  3. Capability-tiered `AppDriver` contract + `driver-web` (Playwright/CDP) with dual oracle (geometry + semantic `see`/`not see` + transition `diff` + failure-only screenshots + SHA-256 recordings).
  4. CLI (`stateflow run checkout.ui`, `stateflow graph checkout.ui`, `stateflow replay ./rec`) + MCP tools (`stateflow_run`, `stateflow_check`) so AI coding agents can run `.ui` specs directly.
  5. End-to-end tests running real `.ui` specs against `examples/scenes/journey.html` and a richer multi-state demo app.
- **Phase 2 — Mobile Bridges (Android & iOS):**
  1. `driver-android`: UIAutomator2 XML → `SpatialSnapshot` adapter + `adb` runner + fixture unit tests (verifiable in CI without an emulator) + live emulator E2E.
  2. `driver-ios`: WDA `XCUIElementSnapshot` → `SpatialSnapshot` adapter + optional ~120-line Swift `#if DEBUG` Tier-2 bridge + Simulator E2E.
- **Phase 3 — Native Desktop Bridges & Rust/WASM Acceleration:**
  macOS `AXUIElement` / Windows UIA adapters, and optional WASM compilation of `crates/spatial-check` so JS and Rust share one compiled geometry core.
