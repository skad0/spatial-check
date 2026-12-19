# `@spatial-check/driver-desktop`

Native Desktop `AppDriver` (`tier1-bounds`) for macOS (`AXUIElement`) and Windows (UI Automation) built for `@spatial-check/stateflow`.

## Install

```sh
npm install -D @spatial-check/stateflow @spatial-check/driver-desktop
```

## Usage

```js
import { parseStateflowFile, runStateflow } from '@spatial-check/stateflow';
import { createDesktopDriver } from '@spatial-check/driver-desktop';

const ir = parseStateflowFile('tests/ui/desktop.ui');
const driver = createDesktopDriver({
  platform: 'macos', // or 'windows'
  appName: 'MyDesktopApp',
  bridgeBin: '/path/to/ax-or-uia-bridge',
});
const result = await runStateflow(ir, driver);
```

You can also use the pure tree mappers directly (`macosAxToSpatial`, `windowsUiaToSpatial`) from `@spatial-check/driver-desktop/ax-mapper`.

Full documentation: [github.com/skad0/spatial-check](https://github.com/skad0/spatial-check#readme).
