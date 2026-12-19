# `@spatial-check/driver-ios`

iOS WebDriverAgent (XCTest) `AppDriver` (`tier1-bounds`) + optional `#if DEBUG` Swift `UIWindow` Tier-2 bridge (`swift/StateflowDebugBridge.swift`) for `@spatial-check/stateflow`.

## Install

```sh
npm install -D @spatial-check/stateflow @spatial-check/driver-ios
```

Requires an iOS Simulator or device running WebDriverAgent (default `http://127.0.0.1:8100`).

## Usage

```js
import { parseStateflowFile, runStateflow } from '@spatial-check/stateflow';
import { createIosDriver } from '@spatial-check/driver-ios';

const ir = parseStateflowFile('tests/ui/mobile-shop.ui');
const driver = createIosDriver({
  bundleId: 'com.example.shop',
  wdaUrl: 'http://127.0.0.1:8100',
  // Optional: enable Tier-2 UILabel truncation & clipsToBounds checks
  // tier2HookUrl: 'http://127.0.0.1:8788/spatial',
});
const result = await runStateflow(ir, driver);
```

Copy `node_modules/@spatial-check/driver-ios/swift/StateflowDebugBridge.swift` into your `#if DEBUG` iOS target to serve `tier2HookUrl`.

Full documentation: [github.com/skad0/spatial-check](https://github.com/skad0/spatial-check#readme).
