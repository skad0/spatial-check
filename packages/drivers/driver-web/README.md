# `@spatial-check/driver-web`

**Web, Electron, and Tauri driver (`tier2-full-layout`) for [`@spatial-check/stateflow`](https://www.npmjs.com/package/@spatial-check/stateflow), built on Playwright + CDP.**

Supports **all 8 `@spatial-check/core` layout rules** (including Shadow DOM, same-origin `<iframe>`, `overflow: hidden` text clipping, and CSS Grid row crush) plus fast CDP viewport resizing across breakpoints (`1280`, `768`, `390`, etc.).

## How It Fits With Other Packages

- **With `@spatial-check/stateflow` CLI (zero boilerplate):** `npx stateflow run app.ui` automatically loads `@spatial-check/driver-web` when installed.
- **Inside existing Playwright tests:** Pass your Playwright `page` directly via `createWebDriver({ page })` so Stateflow reuses your test fixture, auth state, and browser lifecycle.
- **Standalone without `.ui` specs:** If you only want layout matchers (`toPassSpatialAudit`) or URL CLI audits without Stateflow, install [`@spatial-check/core`](https://www.npmjs.com/package/@spatial-check/core) directly instead.

## Install

```sh
npm install -D @spatial-check/stateflow @spatial-check/driver-web playwright
npx playwright install chromium
```

## Usage

### 1. Automatic via Stateflow CLI
```sh
# Web app (launches managed headless Chromium)
npx stateflow run tests/ui/dashboard.ui --base-url http://127.0.0.1:3000 --compact

# Electron or Tauri app (attaches over CDP without killing your app)
npx stateflow run tests/ui/app.ui --cdp http://127.0.0.1:9222 --compact
```

### 2. Programmatic / Inside a Playwright Test
```ts
import { test, expect } from '@playwright/test';
import { parseStateflowFile, runStateflow } from '@spatial-check/stateflow';
import { createWebDriver } from '@spatial-check/driver-web';

test('checkout state graph passes layout & semantics', async ({ page }) => {
  const ir = parseStateflowFile('tests/ui/checkout.ui');
  const driver = createWebDriver({
    page,                         // reuses Playwright's managed page
    ignoreSelectors: ['.toast'],  // optional selectors excluded from layout checks
  });
  const result = await runStateflow(ir, driver, { strategy: 'smart' });
  expect(result.ok).toBe(true);
});
```

### 3. Electron / Tauri via CDP
```js
import { parseStateflowFile, runStateflow } from '@spatial-check/stateflow';
import { createWebDriver } from '@spatial-check/driver-web';

const driver = createWebDriver({
  cdpUrl: 'http://127.0.0.1:9222', // never closes the attached app on stop()
  height: 900,
});
const result = await runStateflow(parseStateflowFile('tests/ui/app.ui'), driver);
```

## Options (`createWebDriver(options)`)

| Option | Default | Description |
|---|---|---|
| `page` | `null` | Existing Playwright `Page` to reuse (driver will not close it) |
| `cdpUrl` | `null` | Connect to a running Chromium/Electron/Tauri app via `connectOverCDP` |
| `platform` | `'web'` / `'electron'` | Capability platform tag (defaults to `'electron'` when `cdpUrl` is set) |
| `isolate` | owned browser: `true`, else `false` | Start every run without cookies or storage. An injected `page` keeps its session (e.g. auth) unless set to `true` |
| `actionTimeoutMs` | `10000` | How long an action waits for its target before failing with `ACTION_FAILED` |
| `height` | `900` | Default viewport height in CSS pixels |
| `rootSelector` | `undefined` | Optional CSS selector limiting DOM geometry probe scope |
| `ignoreSelectors` | `undefined` | CSS selectors excluded from overlap/clip checks |
| `launchOptions` | `{}` | Extra options forwarded to `chromium.launch(...)` |

Also exports `captureSemanticTree` and `resolveSemanticLocator` for custom Playwright integrations.

Docs: [github.com/skad0/spatial-check](https://github.com/skad0/spatial-check#readme).
