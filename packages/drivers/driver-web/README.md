# `@spatial-check/driver-web`

Playwright + CDP `AppDriver` (`tier2-full-layout`) for `@spatial-check/stateflow`, supporting Web apps and Electron/Tauri apps via CDP.

## Install

```sh
npm install -D @spatial-check/stateflow @spatial-check/driver-web playwright
npx playwright install chromium
```

## Usage

Used automatically by `npx stateflow run`, or programmatically:

```js
import { parseStateflowFile, runStateflow } from '@spatial-check/stateflow';
import { createWebDriver } from '@spatial-check/driver-web';

const ir = parseStateflowFile('tests/ui/app.ui');
const driver = createWebDriver({
  // Optional: attach to an Electron or Tauri app over CDP
  // cdpUrl: 'http://127.0.0.1:9222',
});
const result = await runStateflow(ir, driver);
```

Full documentation: [github.com/skad0/spatial-check](https://github.com/skad0/spatial-check#readme).
