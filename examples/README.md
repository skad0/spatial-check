# Examples

Runnable full-stack React reference project, HTML bug scenes, multi-state `.ui` Stateflow specs, companion hooks, and custom/Appium adapters.

## Full React 19 + Vite Reference App (`examples/react-app/`)

| Package | Demonstrates |
|---|---|
| [examples/react-app/](react-app/README.md) | Complete private monorepo React 19 + Vite SaaS workspace app (**12 states, 25 transitions**) with a 4-step Upgrade Wizard, slide-over Invite Drawer, popover menus, companion hooks, live `?bug=` regression simulator, Playwright matchers, `--html`/`--junit`/`--sarif` CI reports, offline SHA-256 replay, and a **What It Can & Cannot Test** guide. |

## `.ui` Stateflow Specs (`examples/specs/`)

| File | Demonstrates |
|---|---|
| [checkout.ui](specs/checkout.ui) | Multi-state checkout app (`examples/scenes/checkout.html`) with `click\|tap`, `alias confirm = click \| tap \| press Enter`, `press Escape \| click outside`, `keep: alignment, gaps`, and `capture screenshot`. |
| [dashboard.ui](specs/dashboard.ui) | Responsive SaaS dashboard (`examples/scenes/dashboard.html`) importing `common.ui`, checking KPI peer symmetry, tab switches, help drawer, and export modal. |
| [journey.ui](specs/journey.ui) | Interactive popover-clip regression (`examples/scenes/journey.html`): catches `POPOVER_CLIP` on `BrokenMenu` and passes `clean_fix`. |
| [mobile-shop.ui](specs/mobile-shop.ui) | Cross-platform Android/iOS/Mobile spec using `import "./common.ui"`, `swipe`, `scroll`, `fill`, `click\|tap`, and named `flow`. |
| [common.ui](specs/common.ui) | Reusable shared `alias` and `always` rules imported by other specs. |
| [checkout.hooks.mjs](specs/checkout.hooks.mjs) | Companion JS hooks (`--hooks`) invoked by `do seedCart(...)`. |

### Quick Commands

Run from the repo root after `npm install`:

```sh
# Validate any .ui spec or print its Mermaid state diagram
npx stateflow validate examples/specs/dashboard.ui
npx stateflow graph examples/specs/dashboard.ui --mermaid

# Serve examples/scenes/ and run Stateflow against live Chromium
npx serve -l 3000 examples/scenes &
npx stateflow run examples/specs/dashboard.ui --base-url http://127.0.0.1:3000 --compact
npx stateflow run examples/specs/checkout.ui --base-url http://127.0.0.1:3000 --record ./rec
npx stateflow replay ./rec

# Direct spatial-check layout audit on any single HTML scene
npx spatial-check audit http://127.0.0.1:3000/mobile-overflow.html --viewports 1280,768,390 --compact
```

## HTML Layout Bug Scenes (`examples/scenes/`)

| Scene | Expected Defect |
|---|---|
| [clean.html](scenes/clean.html) | None (`0` findings across `1280 / 768 / 390`) |
| [mobile-overflow.html](scenes/mobile-overflow.html) | `HORIZONTAL_OVERFLOW` on `390px` |
| [popover-clip.html](scenes/popover-clip.html) | `POPOVER_CLIP` (dropdown clipped by `overflow: hidden` header) |
| [toolbar-clip.html](scenes/toolbar-clip.html) | `CONTAINER_CLIP` (fixed toolbar clips publish button) |
| [sibling-overlap.html](scenes/sibling-overlap.html) | `UNINTENDED_OVERLAP` (negative margin subtitle overlapping heading) |
| [grid-crush.html](scenes/grid-crush.html) | `GRID_ROW_CRUSH` (3-line heading exceeding fixed `48px` row track) |
| [coincidental-align.html](scenes/coincidental-align.html) | `0` `ALIGNMENT_DRIFT` when unrelated header & footer share `x=48px` |
| [journey.html](scenes/journey.html) | Multi-state `idle -> broken popover -> fixed` |
| [checkout.html](scenes/checkout.html) | Multi-state checkout app for `checkout.ui` |
| [dashboard.html](scenes/dashboard.html) | Multi-state SaaS dashboard for `dashboard.ui` |

## Custom & Third-Party Adapters
- [appium-adapter.mjs](appium-adapter.mjs) — Zero-dependency Appium 2 / WebdriverIO adapter for Android (`UiAutomator2` XML) and iOS (`XCUITest` WDA JSON), exposing `auditAppiumScreen(client, opts)` for direct layout checks inside existing Appium tests and `createAppiumDriver(client, opts)` for running `.ui` specs like [mobile-shop.ui](specs/mobile-shop.ui) via `runStateflow()`.
- [origami-adapter.mjs](origami-adapter.mjs) — 67-line example converting an external desktop canvas graph (`origami-desktop`) into canonical `SpatialSnapshot[]`.
