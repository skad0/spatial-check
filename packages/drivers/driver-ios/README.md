# `@spatial-check/driver-ios`

**iOS WebDriverAgent (XCTest) driver, `#if DEBUG` Swift `UIWindow` Tier-2 bridge, and pure WDA/UIKit-to-`SpatialSnapshot` mapper for [`@spatial-check/stateflow`](https://www.npmjs.com/package/@spatial-check/stateflow) and [`@spatial-check/core`](https://www.npmjs.com/package/@spatial-check/core).**

Maps `XCUIElementSnapshot` JSON (already in logical points `pt`) or enriched `UIWindow` JSON into canonical `SpatialSnapshot` geometry for fast, deterministic iOS layout verification.

## Capability Tier & Rules Checked

- **Default (`tier1-bounds`, black-box via WebDriverAgent):**
  Checks `HORIZONTAL_OVERFLOW`, `UNINTENDED_OVERLAP`, `POPOVER_CLIP`, `PEER_ASYMMETRY`, `TARGET_TOO_SMALL`, `FORBIDDEN_TEXT`, and transition `diff()` regressions. Tier-2-only rules report `skipped`.
- **With bundled Swift debug bridge (`tier2-full-layout`):**
  Drop `swift/StateflowDebugBridge.swift` into your `#if DEBUG` iOS target and pass `swiftHookUrl: 'http://127.0.0.1:8101'` to enable exact `UILabel.sizeThatFits()` truncation, `clipsToBounds`, and `UIScrollView.contentSize` (`CONTAINER_CLIP`) checks in `< 5 ms`. `GRID_ROW_CRUSH` applies to CSS Grid only and is always `skipped`.

## Use With Stateflow OR Standalone With `@spatial-check/core`

### 1. Run `.ui` Stateflow Specs Against iOS Simulator / Device
```sh
npm install -D @spatial-check/stateflow @spatial-check/driver-ios
```

Requires a running WebDriverAgent server (default `http://127.0.0.1:8100`).

```js
import { parseStateflowFile, runStateflow } from '@spatial-check/stateflow';
import { createIosDriver } from '@spatial-check/driver-ios';

const ir = parseStateflowFile('tests/ui/mobile-shop.ui');
const driver = createIosDriver({
  bundleId: 'com.example.shop',
  wdaUrl: 'http://127.0.0.1:8100',
  udid: 'booted',
  // Optional: enable Tier-2 UIWindow truncation & clipsToBounds checks
  // swiftHookUrl: 'http://127.0.0.1:8101',
});

const result = await runStateflow(ir, driver, { strategy: 'smart' });
if (!result.ok) process.exit(1);
```

To enable the optional Tier-2 bridge in your iOS debug build, copy `node_modules/@spatial-check/driver-ios/swift/StateflowDebugBridge.swift` into your app target and call:
```swift
#if DEBUG
StateflowDebugBridge.shared.start(port: 8101)
#endif
```

### 2. Standalone WDA / UIKit Tree Audit (No `.ui` Spec Needed)
Already fetching `/source?format=json` from WebDriverAgent or Appium XCUITest? Feed it straight into `@spatial-check/core`:

```sh
npm install -D @spatial-check/core @spatial-check/driver-ios
```

```js
import { audit } from '@spatial-check/core';
import { iosTreeToSpatial } from '@spatial-check/driver-ios/wda-mapper';

const { snapshot } = iosTreeToSpatial(wdaSourceJson, {
  bundleId: 'com.example.shop',
  screenWidthPt: 390,
  screenHeightPt: 844,
});

const report = audit([snapshot], { minTargetPx: 44 }); // 44pt Apple HIG touch targets
```

## Options (`createIosDriver(options)`)

| Option | Default | Description |
|---|---|---|
| `bundleId` | `'com.example.app'` | iOS app bundle identifier |
| `wdaUrl` | `'http://127.0.0.1:8100'` | WebDriverAgent HTTP endpoint |
| `udid` | `'booted'` | Simulator UDID used for `xcrun simctl openurl` deep links |
| `swiftHookUrl` | `null` | Optional `StateflowDebugBridge` base URL (fetches `<swiftHookUrl>/spatial-tree`, upgrades to `tier2-full-layout`) |
| `screenWidthPt` / `screenHeightPt` | derived from root element | Explicit viewport bounds in logical points |
| `httpRequest` / `execSimctl` | `fetch` / `xcrun simctl` | Optional adapters for mocking or custom transports |

Docs: [github.com/skad0/spatial-check](https://github.com/skad0/spatial-check#readme).
