# Examples

| Example | Shows |
|---|---|
| [react-app](react-app/README.md) | A realistic React app with specs, hooks, reports, and bugs you can switch on. **Start here** |
| [scenes](scenes) and [specs](specs) | Small HTML pages with one defect each, and specs for the interactive ones |
| [appium-adapter.mjs](appium-adapter.mjs) | A driver for Appium 2, for Android and iOS |
| [origami-adapter.mjs](origami-adapter.mjs) | Checking a canvas app by converting its own scene graph |

## Run the scenes

From the repository root, after `npm install`:

```sh
npx vite examples/scenes --port 3000
```

In another terminal:

```sh
npx spatial-check audit http://localhost:3000/mobile-overflow.html --viewports 1280,390
npx stateflow run examples/specs/checkout.ui --base-url http://localhost:3000
```

| Scene | Defect |
|---|---|
| [clean.html](scenes/clean.html) | None |
| [mobile-overflow.html](scenes/mobile-overflow.html) | `HORIZONTAL_OVERFLOW` at 390px only |
| [popover-clip.html](scenes/popover-clip.html) | `POPOVER_CLIP` by a header with `overflow: hidden` |
| [toolbar-clip.html](scenes/toolbar-clip.html) | `CONTAINER_CLIP` of a button |
| [sibling-overlap.html](scenes/sibling-overlap.html) | `UNINTENDED_OVERLAP` from a negative margin |
| [grid-crush.html](scenes/grid-crush.html) | `GRID_ROW_CRUSH` in a 48px row |
| [coincidental-align.html](scenes/coincidental-align.html) | None: unrelated elements that happen to line up are not compared |

| Spec | Scene | Shows |
|---|---|---|
| [checkout.ui](specs/checkout.ui) | [checkout.html](scenes/checkout.html) | Aliases, several ways to close a menu, `keep:` |
| [dashboard.ui](specs/dashboard.ui) | [dashboard.html](scenes/dashboard.html) | Importing [common.ui](specs/common.ui), tabs, a drawer and a dialog |
| [journey.ui](specs/journey.ui) | [journey.html](scenes/journey.html) | A spec that fails: one of its menus is clipped |
| [mobile-shop.ui](specs/mobile-shop.ui) | none, needs a native app | Swipes, scrolling and deep links |
