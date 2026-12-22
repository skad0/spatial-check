# `@spatial-check/driver-desktop`

**Native macOS (`AXUIElement`) and Windows (UI Automation) desktop driver (`tier1-bounds`) + pure accessibility-tree mappers for [`@spatial-check/stateflow`](https://www.npmjs.com/package/@spatial-check/stateflow) and [`@spatial-check/core`](https://www.npmjs.com/package/@spatial-check/core).**

Translates macOS `AXPosition`/`AXSize` or Windows UIA `BoundingRectangle` trees into window-relative `SpatialSnapshot` coordinates so you can catch overflow, sibling overlap, clipped popovers, alignment drift, and small hit targets on native desktop apps. *(For Electron or Tauri apps, use [`@spatial-check/driver-web`](https://www.npmjs.com/package/@spatial-check/driver-web) over CDP instead for full Tier-2 DOM checks.)*

## Capability Tier & Rules Checked

- **`tier1-bounds`:** Checks `HORIZONTAL_OVERFLOW`, `UNINTENDED_OVERLAP`, `POPOVER_CLIP`, `PEER_ASYMMETRY`, `TARGET_TOO_SMALL`, `FORBIDDEN_TEXT`, and transition `diff()` regressions (`ALIGNMENT_DRIFT`, `GAP_COLLAPSE`, `OVERLAP`, `BREAKPOINT_OVERFLOW`). Tier-2 CSS-only rules (`CONTAINER_CLIP`, `GRID_ROW_CRUSH`) report `skipped`.

## Use With Stateflow OR Standalone With `@spatial-check/core`

### 1. Run `.ui` Stateflow Specs on a Native macOS / Windows App
```sh
npm install -D @spatial-check/stateflow @spatial-check/driver-desktop
```

Supply either a CLI bridge binary (`bridgeBin`) or an in-process async function (`execBridge`):

```js
import { parseStateflowFile, runStateflow } from '@spatial-check/stateflow';
import { createDesktopDriver } from '@spatial-check/driver-desktop';

const ir = parseStateflowFile('tests/ui/desktop.ui');
const driver = createDesktopDriver({
  platform: 'macos',              // 'macos' | 'windows' (auto-detected from process.platform)
  appName: 'MyDesktopApp',
  height: 800,
  bridgeBin: './bin/ax-bridge',   // OR pass `execBridge: async (cmd) => ...`
});

const result = await runStateflow(ir, driver, { strategy: 'smart' });
```

### 2. Standalone Tree Mapping (No Bridge Binary or `.ui` Spec Needed)
Already dumping macOS Accessibility (`AXUIElement`) or Windows UI Automation JSON in Swift, Python, C#, or PowerShell? Map it directly into `@spatial-check/core`:

```sh
npm install -D @spatial-check/core @spatial-check/driver-desktop
```

```js
import { audit, diff } from '@spatial-check/core';
import { macosAxToSpatial, windowsUiaToSpatial } from '@spatial-check/driver-desktop/ax-mapper';

const { snapshot } = macosAxToSpatial(axWindowJson, { appName: 'Notes' });
// or: const { snapshot } = windowsUiaToSpatial(uiaWindowJson, { appName: 'Notes' });

const report = audit([snapshot], { minTargetPx: 24 });
```

> **Experimental:** this package ships the driver and tree mappers but no bridge binary, and it is tested against recorded accessibility trees, not live apps.

## Bridge JSON Protocol (`bridgeBin` / `execBridge`)

When using `bridgeBin`, the driver invokes `bridgeBin '<json>'` and parses JSON from `stdout`. Operations sent:

| `cmd.op` | Fields | Expected Response |
|---|---|---|
| `attach` / `detach` | `appName` | `{}` |
| `reset` / `open` | `appName`, `target?` / `url?` | `{}` |
| `resize` | `appName`, `width`, `height` | `{}` |
| `dump` | `appName`, `width?` | Root macOS `AXWindow` or Windows UIA `Window` JSON tree |
| `press` / `setValue` | `appName`, `id`, `rect` / `value` | `{}` |
| `hover` / `clickPoint` | `appName`, `rect` / `x`, `y` | `{}` |
| `key` / `screenshot` | `appName`, `key` / `outPath` | `{}` |

Docs: [github.com/skad0/spatial-check](https://github.com/skad0/spatial-check#readme).
