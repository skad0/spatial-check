// Using @spatial-check/core on its own, inside ordinary Playwright code and without .ui specs.
// With @playwright/test, call `expect.extend(spatialMatchers)` once and write
// `await expect(page).toPassSpatialAudit(...)`.

import assert from 'node:assert/strict';
import { it } from 'node:test';
import { diff } from '@spatial-check/core';
import { capture, runJourney, spatialMatchers } from '@spatial-check/core/playwright';
import { useApp } from './support.mjs';

const app = useApp();
const viewports = [1280, 390];

function assertMatch({ pass, message }) {
  assert.ok(pass, message());
}

it('audits a page at several widths', async () => {
  const page = await app.browser.newPage();
  await page.goto(app.url);
  assertMatch(await spatialMatchers.toPassSpatialAudit(page, { viewports: [1280, 768, 390], minTargetPx: 24 }));
});

it('checks that opening a menu moves nothing else', async () => {
  const page = await app.browser.newPage();
  await page.goto(app.url);
  const before = await capture(page, { viewports: [1280] });
  await page.getByRole('button', { name: 'Actions' }).click();
  assertMatch(spatialMatchers.toHaveNoSpatialRegressions(diff(before, await capture(page, { viewports: [1280] }))));
});

it('audits every step of a journey', async () => {
  const page = await app.browser.newPage();
  await page.goto(app.url);
  const visit = (path) => async (p) => {
    await p.goto(app.url + path);
    await p.getByRole('heading', { level: 1 }).waitFor();
  };
  const journey = await runJourney(page, {
    viewports,
    steps: [{ name: 'overview' }, { name: 'team', act: visit('/team') }, { name: 'settings', act: visit('/settings') }],
  });
  assertMatch(spatialMatchers.toPassAllSteps(journey));
});
