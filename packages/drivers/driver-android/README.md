# @spatial-check/driver-android

Runs [Stateflow](https://www.npmjs.com/package/@spatial-check/stateflow) specs on Android through `adb`, and converts UIAutomator dumps for layout checks.

> **Experimental.** Tested with recorded UI dumps, not on devices in CI. Please report what you find.

```sh
npm install -D @spatial-check/stateflow @spatial-check/driver-android
```

Needs `adb` on your `PATH` and a connected device or emulator.

## Run a spec

```js
import { formatStateflowReport, parseStateflowFile, runStateflow } from '@spatial-check/stateflow';
import { createAndroidDriver } from '@spatial-check/driver-android';

const driver = createAndroidDriver({ packageName: 'com.example.shop' });
const result = await runStateflow(parseStateflowFile('shop.ui'), driver);
console.log(formatStateflowReport(result));
```

Set `base` in the spec to your deep-link scheme, such as `base "shop://"`.

## Check a dump you already have

```js
import { audit } from '@spatial-check/core';
import { androidXmlToSpatial } from '@spatial-check/driver-android';

const { snapshot } = androidXmlToSpatial(xml, { density: 3, screenWidthPx: 1080, screenHeightPx: 2400 });
const report = audit([snapshot], { minTargetPx: 48 });
```

Sizes are converted to dp.

## What is checked

A UIAutomator dump has bounding boxes only, so `CONTAINER_CLIP` is skipped. If your debug build can serve a richer dump over HTTP, pass its address as `tier2HookUrl` to enable it. Add these attributes to the usual nodes:

| Attribute | Meaning |
|---|---|
| `clips-children="true"` | The view cuts off its content |
| `scroll-width-dp`, `scroll-height-dp` | Size of the content |
| `spatial-ignore="true"` | Skip this view |
| `peer-group` | Compare heights with views that have the same value |

`GRID_ROW_CRUSH`, `TEXT_OCCLUDED`, `BROKEN_WORD` and `SECTION_COLLAPSE` need a browser and are always skipped.

## Options

| `createAndroidDriver` option | Default | |
|---|---|---|
| `packageName` | | Application ID to launch and reset. With it, every run starts with the app stopped |
| `serial` | the only device | Which device to use, from `adb devices` |
| `density`, `screenWidthPx`, `screenHeightPx` | read from the device | |
| `actionTimeoutMs` | `10000` | How long an action waits for its target |
| `tier2HookUrl` | | Address of the richer dump |
| `fetchHook` | HTTP GET | `async (url) => xml`, to fetch it another way |
| `execAdb` | runs `adb` | `async (args) => output`, for a remote device or tests |

`parseUiAutomatorXml` and `parseAndroidBounds` are exported for reading dumps yourself.

[MIT](https://github.com/skad0/spatial-check/blob/main/LICENSE)
