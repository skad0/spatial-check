# `@spatial-check/driver-android`

**Android ADB / UIAutomator2 driver + pure XML-to-`SpatialSnapshot` mapper for [`@spatial-check/stateflow`](https://www.npmjs.com/package/@spatial-check/stateflow) and [`@spatial-check/core`](https://www.npmjs.com/package/@spatial-check/core).**

Converts Android UIAutomator XML bounds (`[x1,y1][x2,y2]` in physical pixels) into logical **`dp`** coordinates using the device density (`wm density` / `wm size`) so layout rules work identically across phone screens.

## Capability Tier & Rules Checked

- **Default (`tier1-bounds`, zero app code changes):**
  Checks `HORIZONTAL_OVERFLOW`, `UNINTENDED_OVERLAP`, `POPOVER_CLIP`, `PEER_ASYMMETRY`, `TARGET_TOO_SMALL`, `FORBIDDEN_TEXT`, and transition `diff()` regressions. Tier-2-only rules (`CONTAINER_CLIP`, `GRID_ROW_CRUSH`) are reported explicitly as `skipped` instead of false-passing.
- **Optional Tier-2 (`tier2HookUrl`):**
  Upgrades to `tier2-full-layout` and adds `CONTAINER_CLIP`, using enriched layout XML from an in-app debug endpoint (Compose / Android View). The driver fetches the URL itself; pass `fetchHook` to override how. `GRID_ROW_CRUSH` applies to CSS Grid only and is always `skipped`.

## Use With Stateflow OR Standalone With `@spatial-check/core`

### 1. Run `.ui` Stateflow Specs on an Emulator / Device
```sh
npm install -D @spatial-check/stateflow @spatial-check/driver-android
```

Requires `adb` on `PATH` with an attached device (`adb devices`).

```js
import { parseStateflowFile, runStateflow } from '@spatial-check/stateflow';
import { createAndroidDriver } from '@spatial-check/driver-android';

const ir = parseStateflowFile('tests/ui/mobile-shop.ui');
const driver = createAndroidDriver({
  packageName: 'com.example.shop',
  serial: 'emulator-5554', // optional (defaults to the single connected adb device)
});

const result = await runStateflow(ir, driver, { strategy: 'smart' });
if (!result.ok) process.exit(1);
```

### 2. Standalone XML Audit (No `.ui` Spec or Stateflow Needed)
Already dumping UIAutomator XML from Appium, Espresso, or `adb exec-out uiautomator dump /dev/tty`? Map it straight into `@spatial-check/core`:

```sh
npm install -D @spatial-check/core @spatial-check/driver-android
```

```js
import { audit } from '@spatial-check/core';
import { androidXmlToSpatial } from '@spatial-check/driver-android/xml-mapper';

const { snapshot } = androidXmlToSpatial(xmlString, {
  density: 3,            // 480dpi -> 3.0 (physical px / density = dp)
  screenWidthPx: 1080,
  screenHeightPx: 2400,
  packageName: 'com.example.shop',
});

const report = audit([snapshot], { minTargetPx: 44 }); // 44dp touch targets
```

## Options (`createAndroidDriver(options)`)

| Option | Default | Description |
|---|---|---|
| `packageName` | `'com.example.app'` | Android application ID launched/reset via `adb shell monkey` / `am force-stop` |
| `serial` | `null` | Optional `adb -s <serial>` target when multiple devices are attached |
| `density` / `screenWidthPx` / `screenHeightPx` | auto-detected via `wm` | Override device density scale & screen size |
| `tier2HookUrl` | `null` | Optional in-app debug hook upgrading driver capabilities to `tier2-full-layout` |
| `fetchHook` | HTTP GET | Optional `async (url) => xml` replacing the default request to `tier2HookUrl` |
| `execAdb` | `adb` CLI | Custom async command runner for unit tests or remote ADB bridges |

Docs: [github.com/skad0/spatial-check](https://github.com/skad0/spatial-check#readme).
