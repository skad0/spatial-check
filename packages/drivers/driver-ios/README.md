# @spatial-check/driver-ios

Runs [Stateflow](https://www.npmjs.com/package/@spatial-check/stateflow) specs on the iOS simulator through WebDriverAgent, and converts its UI trees for layout checks.

> **Experimental.** Tested with recorded UI trees, not on simulators in CI. Please report what you find.

```sh
npm install -D @spatial-check/stateflow @spatial-check/driver-ios
```

Needs Xcode and a running [WebDriverAgent](https://github.com/appium/WebDriverAgent). Launching the app and opening links use `simctl`, so physical devices are not supported.

## Run a spec

```js
import { formatStateflowReport, parseStateflowFile, runStateflow } from '@spatial-check/stateflow';
import { createIosDriver } from '@spatial-check/driver-ios';

const driver = createIosDriver({ bundleId: 'com.example.shop' });
const result = await runStateflow(parseStateflowFile('shop.ui'), driver);
console.log(formatStateflowReport(result));
```

## Check a tree you already have

```js
import { audit } from '@spatial-check/core';
import { iosTreeToSpatial } from '@spatial-check/driver-ios';

const { snapshot } = iosTreeToSpatial(wdaSource, { screenWidthPt: 390, screenHeightPt: 844 });
const report = audit([snapshot], { minTargetPx: 44 });
```

`wdaSource` is the JSON from WebDriverAgent's `/source?format=json`. Sizes are in points.

## What is checked

WebDriverAgent reports bounding boxes only, so `CONTAINER_CLIP` is skipped. To enable it, which also finds truncated labels, add the included debug bridge to your app:

1. Copy `node_modules/@spatial-check/driver-ios/swift/StateflowDebugBridge.swift` into the app target.
2. Start it in debug builds:

   ```swift
   #if DEBUG
   StateflowDebugBridge.shared.start(port: 8101)
   #endif
   ```
3. Pass `swiftHookUrl: 'http://127.0.0.1:8101'` to the driver.

`GRID_ROW_CRUSH`, `TEXT_OCCLUDED`, `BROKEN_WORD` and `SECTION_COLLAPSE` need a browser and are always skipped.

## Options

| `createIosDriver` option | Default | |
|---|---|---|
| `bundleId` | | App to launch and reset. With it, every run starts with the app stopped |
| `wdaUrl` | `http://127.0.0.1:8100` | WebDriverAgent address |
| `sessionId` | a new session | Use an existing WebDriverAgent session |
| `udid` | `booted` | Which simulator |
| `actionTimeoutMs` | `10000` | How long an action waits for its target |
| `swiftHookUrl` | | Address of the debug bridge |
| `screenWidthPt`, `screenHeightPt` | from the tree | |
| `httpRequest`, `execSimctl` | `fetch`, `xcrun simctl` | Replacements, for tests or remote machines |

[MIT](https://github.com/skad0/spatial-check/blob/main/LICENSE)
