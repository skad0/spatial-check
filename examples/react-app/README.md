# PulseBoard — Real React 19 + Vite Reference Setup (`@spatial-check/core` + `@spatial-check/stateflow`)

A complete, private (`"private": true`, never published to npm) React 19 + Vite SaaS workspace app demonstrating how to wire **`@spatial-check/core`** and **`@spatial-check/stateflow`** into a real frontend project for multi-step user journey E2E tests, responsive layout auditing, CI reporting (`--html`, `--junit`, `--sarif`), and offline `<200ms` SHA-256 CI replay.

---

## Project Layout

```text
examples/react-app/
├── package.json                 # Private workspace package ("private": true)
├── vite.config.js               # Standard React 19 + Vite config
├── index.html
├── src/
│   ├── main.jsx
│   ├── App.jsx                  # Topbar, tabs (Overview/Invoices/Team), popover menu, KPI grid, ?bug= modes
│   ├── styles.css               # Responsive layout across 1280px, 768px & 390px
│   └── components/
│       ├── UpgradeWizard.jsx    # 4-step modal wizard (Plan -> Billing + Promo -> Review -> Success)
│       └── InviteDrawer.jsx     # Slide-over team invite drawer (email + role select + Escape/backdrop close)
└── tests/
    ├── ui/
    │   ├── workspace.ui         # 12-state, 25-transition declarative Stateflow spec
    │   └── workspace.hooks.mjs  # Companion JS hook (`do seedWorkspace(...)`)
    └── e2e.test.mjs             # Live Chromium E2E suite (Stateflow, Replay, Playwright Matchers & ?bug= catches)
```

---

## Quick Commands

Run from the monorepo root (after `npm install`):

```sh
# 1. Validate the .ui spec & inspect its Mermaid state graph (no browser needed)
npm --workspace examples/react-app run test:ui:validate
npm --workspace examples/react-app run test:ui:graph

# 2. Build the React app & run the full live Chromium E2E suite (5 test suites, ~12s)
#    Writes test-results/{stateflow-report.html,junit.xml,results.sarif,recordings/,shots/}
npm --workspace examples/react-app test

# 3. Replay the saved SHA-256 recording offline (zero browser, <200ms)
npm --workspace examples/react-app run test:ui:replay

# 4. Or run the React dev server interactively and test live with the Stateflow CLI:
npm --workspace examples/react-app run dev
# In another terminal:
npm --workspace examples/react-app run test:ui:run
```

---

## Modeled Multi-Step User Journey (12 States, 25 Transitions)

Generated directly from [tests/ui/workspace.ui](tests/ui/workspace.ui):

```mermaid
stateDiagram-v2
  [*] --> Overview
  Overview --> ActionsMenu : click|tap 'Actions'
  Overview --> UpgradeStep1_Plan : click|tap 'Upgrade Plan'
  Overview --> InvoicesView : click|tap 'Invoices'
  Overview --> TeamView : click|tap 'Team'
  ActionsMenu --> Overview : press Escape | click outside
  ActionsMenu --> InviteDrawer : click|tap 'Invite member'
  UpgradeStep1_Plan --> UpgradeStep2_Billing : select Enterprise -> Continue
  UpgradeStep2_Billing --> UpgradeStep2_PromoApplied : fill Company/Email/SAVE20 -> Apply promo
  UpgradeStep2_PromoApplied --> UpgradeStep3_Review : Review Order
  UpgradeStep3_Review --> UpgradeSuccess : Confirm Upgrade
  UpgradeSuccess --> Overview : Return to Workspace
  InvoicesView --> InvoicesOverdue : Overdue chip
  InvoicesOverdue --> InvoicesView : All chip
  TeamView --> InviteDrawer : Invite member
  InviteDrawer --> TeamMemberInvited : fill Email + select Role -> Send Invite
  TeamMemberInvited --> Overview : Overview tab
```

Every single state is verified across **`1280px`**, **`768px`**, and **`390px`** for:
- Geometry invariants (`layout: strict`, `tap >= 24px`, `forbid /\{\{[^}]+\}\}|undefined|NaN/`)
- Semantic visibility (`see` / `not see` roles, headings, menus, dialogs, banners)
- Transition layout stability (`keep: alignment, gaps` via `diff()`)
- Opt-in PNG screenshots on `UpgradeStep3_Review` and `UpgradeSuccess` (plus automatic screenshots on any failure)

### Interactive Bug Simulator (`?bug=<mode>`)

Append `?bug=<mode>` to the URL (or see Test 5 in [tests/e2e.test.mjs](tests/e2e.test.mjs)) to see live catches:

| Query Param | Simulated React Defect | Caught By |
|---|---|---|
| `?bug=mobile-overflow` | `min-width: 520px` hero card breaks `390px` (passes `1280px`) | `HORIZONTAL_OVERFLOW` |
| `?bug=popover-clip` | `overflow: hidden` on topbar clips open Actions menu | `POPOVER_CLIP` |
| `?bug=peer-asymmetry` | Middle KPI card height diverges from sibling cards | `PEER_ASYMMETRY` |
| `?bug=template-leak` | Renders raw `{{invoice.raw_id}}` in KPI subtitle | `FORBIDDEN_TEXT` |
| `?bug=tiny-target` | Shrinks `Actions` button to `18×18px` | `TARGET_TOO_SMALL` |
| `?bug=broken-wizard` | `Apply promo` fails to show `"20% discount applied"` | `SEMANTIC_MISSING` (annotated on `.ui` line in SARIF) |

---

## What `spatial-check` + Stateflow CAN and CANNOT Test

A practical guide for engineers and AI coding agents deciding what to verify with this stack vs. complementary tools.

### What It CAN Test (High-Signal, Fast, Deterministic)

| Category | Concrete Examples |
|---|---|
| **Multi-step user flows & state machines** | Wizards, checkout funnels, drawers, modals, tabs, filters, form fill/select/submit, back-navigation, `Escape` & backdrop-click dismissal. |
| **Responsive geometry across breakpoints** | `HORIZONTAL_OVERFLOW`, `UNINTENDED_OVERLAP` (leaves & sibling containers), `CONTAINER_CLIP`, `POPOVER_CLIP`, `GRID_ROW_CRUSH`, `PEER_ASYMMETRY` at any viewport list (`1280, 768, 390`, etc.). |
| **Layout regressions across transitions** | `diff()` catches `ALIGNMENT_DRIFT`, `GAP_COLLAPSE`, `OVERLAP`, and `BREAKPOINT_OVERFLOW` while filtering out coincidental cross-section alignment noise. |
| **Touch/click usability & content leaks** | `TARGET_TOO_SMALL` (`tap >= 24px` or `44px`) and `FORBIDDEN_TEXT` (`{{token}}`, `undefined`, `NaN`, leaked internal IDs). |
| **Semantic / ARIA UI contracts** | `see` / `not see` for headings, buttons, dialogs, menus + required items, error alerts, and dynamic state updates (works through open Shadow DOM and same-origin iframes). |
| **Automatic exploration & fuzz shrinking** | `smart` minimal-reset 100% graph traversal, `all-paths` enumeration, `explicit` smoke flows, and seeded `fuzz` with automatic minimal reproducer shrinking. |
| **Auth / data setup & offline CI replay** | Companion JS hooks (`do seedWorkspace(...)`) for auth/DB/API setup + `<200ms` zero-browser SHA-256 CI replay + HTML/JUnit/SARIF reports. |

### What It CANNOT (or Intentionally Does NOT) Test — and What to Pair It With

| Limitation | Why | Recommended Companion Tool |
|---|---|---|
| **Visual aesthetics, colors, fonts & WCAG contrast** | Inspects bounding boxes, overflow styles & ARIA text—not pixels, color palettes, dark-mode legibility, or font kerning. | `axe-core` / `@axe-core/playwright` (color contrast & full WCAG rules) + human review of opt-in `capture screenshot` PNGs. |
| **Inside `<canvas>`, WebGL, `<video>`, or cross-origin `<iframe>`** | Browser SOP blocks cross-origin iframe inspection; `<canvas>` is a single DOM box. | Emit a custom `SpatialSnapshot` adapter for canvas/WebGL scene graphs (see [examples/origami-adapter.mjs](../origami-adapter.mjs)). |
| **Image aesthetics / broken-photo visual quality** | Checks `<img>` geometry (overflow/overlap/zero-size), not whether an image is blurry, cropped awkwardly, or visually wrong. | Targeted pixel/visual snapshots only on hero media screens. |
| **Animation smoothness & mid-transition jank** | Intentionally waits for fonts and finite CSS transitions/animations (up to 2 s) to inspect **settled** layout without flake. | Chrome DevTools Performance trace / Lighthouse for FPS & CLS profiling. |
| **Deep backend / database invariants not shown in UI** | Dual oracle observes rendered DOM & accessibility semantics. | Backend unit/integration tests or assertions inside companion JS hooks (`do ...()`). |
| **Exact pixel-for-pixel visual identity** | Designed to eliminate brittle cross-OS font/AA pixel-diff noise while catching structural bugs. | Use `capture screenshot` on key milestone states when pixel sign-off is needed. |
