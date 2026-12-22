# @spatial-check/core

Find broken layouts by measuring them: overflow, overlap, clipped menus, crushed rows, tiny tap targets. No baseline images, no runtime dependencies.

```sh
npm install -D @spatial-check/core playwright
npx playwright install chromium
```

Playwright is only needed to open pages. The engine works without it.

## Check a page

```sh
npx spatial-check audit http://localhost:3000 --viewports 1280,768,390 --html report.html
```

It exits with `1` if something is wrong. Other commands compare two captures and replay recordings; see the [CLI reference](https://github.com/skad0/spatial-check/blob/main/docs/CLI.md).

![Report: a card that overflows a 390px screen](https://raw.githubusercontent.com/skad0/spatial-check/main/docs/images/spatial-check-html-report.png)

## In Playwright tests

```ts
import { test, expect } from '@playwright/test';
import { capture, diff, spatialMatchers } from '@spatial-check/core/playwright';

expect.extend(spatialMatchers);

test('the page fits every screen', async ({ page }) => {
  await page.goto('http://localhost:3000');
  await expect(page).toPassSpatialAudit({ viewports: [1280, 768, 390], minTargetPx: 24 });
});

test('opening filters moves nothing else', async ({ page }) => {
  await page.goto('http://localhost:3000');
  const before = await capture(page);
  await page.getByRole('button', { name: 'Filters' }).click();
  expect(diff(before, await capture(page))).toHaveNoSpatialRegressions();
});
```

## Without a browser

```js
import { audit } from '@spatial-check/core';

const report = audit(snapshots, { minTargetPx: 24 });
```

`snapshots` can come from anything that knows where its elements are, in the [snapshot format](https://github.com/skad0/spatial-check/blob/main/INTERFACE.md).

## More

- [Rules](https://github.com/skad0/spatial-check/blob/main/docs/RULES.md): what is checked, what is ignored, how to silence a finding
- [API](https://github.com/skad0/spatial-check/blob/main/docs/API.md) and [CLI](https://github.com/skad0/spatial-check/blob/main/docs/CLI.md), including the MCP server for coding agents
- [Troubleshooting](https://github.com/skad0/spatial-check/blob/main/docs/TROUBLESHOOTING.md)
- [`@spatial-check/stateflow`](https://www.npmjs.com/package/@spatial-check/stateflow): check every state of an app, not just one page

[MIT](https://github.com/skad0/spatial-check/blob/main/LICENSE)
