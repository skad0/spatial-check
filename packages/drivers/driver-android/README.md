# `@spatial-check/driver-android`

Android ADB / UIAutomator2 `AppDriver` (`tier1-bounds`, with optional Compose/View Tier-2 debug hook) for `@spatial-check/stateflow`.

## Install

```sh
npm install -D @spatial-check/stateflow @spatial-check/driver-android
```

Requires `adb` on `PATH` and an attached Android emulator or device (`adb devices`).

## Usage

```js
import { parseStateflowFile, runStateflow } from '@spatial-check/stateflow';
import { createAndroidDriver } from '@spatial-check/driver-android';

const ir = parseStateflowFile('tests/ui/mobile-shop.ui');
const driver = createAndroidDriver({
  packageName: 'com.example.shop',
  // Optional: device serial (`adb devices`) and Tier-2 Compose/View debug hook URL
  // serial: 'emulator-5554',
  // tier2HookUrl: 'http://127.0.0.1:8787/spatial',
});
const result = await runStateflow(ir, driver);
```

Full documentation: [github.com/skad0/spatial-check](https://github.com/skad0/spatial-check#readme).
