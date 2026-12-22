# @spatial-check/driver-web

Runs [Stateflow](https://www.npmjs.com/package/@spatial-check/stateflow) specs in Chromium, Electron and Tauri, using Playwright.

```sh
npm install -D @spatial-check/stateflow @spatial-check/driver-web playwright
npx playwright install chromium
```

`npx stateflow run` finds this package by itself. Use it directly to run specs from your own tests.

## In a Playwright test

```ts
import { test, expect } from '@playwright/test';
import { formatStateflowReport, parseStateflowFile, runStateflow } from '@spatial-check/stateflow';
import { createWebDriver } from '@spatial-check/driver-web';

test('checkout', async ({ page }) => {
  const result = await runStateflow(parseStateflowFile('checkout.ui'), createWebDriver({ page }));
  expect(result.ok, formatStateflowReport(result)).toBe(true);
});
```

## Electron and Tauri

Start the app with a remote debugging port, then attach to it. The driver never closes an app it did not start.

```sh
npx stateflow run app.ui --cdp http://127.0.0.1:9222
```

## Options

| `createWebDriver` option | Default | |
|---|---|---|
| `page` | | Use this Playwright page instead of launching a browser |
| `cdpUrl` | | Attach to a running app |
| `isolate` | `true` if the driver launched the browser | Start every run without cookies or storage. With your own `page` the session is kept unless you set this |
| `actionTimeoutMs` | `10000` | How long an action waits for its target |
| `height` | `900` | Viewport height |
| `ignoreSelectors` | | Elements to leave out of layout checks, with their contents |
| `idAttributes` | `['data-testid', 'id']` | Attributes that name an element in layout findings, most preferred first |
| `rootSelector` | whole page | Check the layout of this subtree only |
| `launchOptions` | | Passed to `chromium.launch()` |
| `platform` | `'web'`, or `'electron'` with `cdpUrl` | Name shown in reports |

`driver.page` is the current Playwright page, for use in [hooks](https://github.com/skad0/spatial-check/blob/main/docs/SPEC_LANGUAGE.md#hooks).

`captureSemanticTree` and `resolveSemanticLocator`, the functions behind `see` and action targets, are exported for custom integrations.

[MIT](https://github.com/skad0/spatial-check/blob/main/LICENSE)
