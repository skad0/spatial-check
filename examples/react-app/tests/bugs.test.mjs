// Every `?bug=` regression must be caught by the check it demonstrates, and by nothing on a wide
// screen when it only breaks a phone.

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { auditPage } from '@spatial-check/core/playwright';
import { createWebDriver } from '@spatial-check/driver-web';
import { formatStateflowReport, parseStateflowFile, runStateflow } from '@spatial-check/stateflow';
import { resultsPath, specPath, useApp } from './support.mjs';
import hooks from './ui/workspace.hooks.mjs';

const app = useApp();
const auditOptions = { minTargetPx: 24, forbiddenText: [/\{\{[^}]+\}\}/] };

const LAYOUT_BUGS = [
  { bug: 'mobile-overflow', kind: 'HORIZONTAL_OVERFLOW', at: 390, cleanAt: 1280 },
  { bug: 'popover-clip', kind: 'POPOVER_CLIP', at: 1280, open: 'Actions' },
  { bug: 'card-overlap', kind: 'UNINTENDED_OVERLAP', at: 1280, cleanAt: 390 },
  { bug: 'text-spill', kind: 'UNINTENDED_OVERLAP', at: 390, cleanAt: 1280, path: '/invoices', waitFor: 'INV-2026-104' },
  { bug: 'clipped-toolbar', kind: 'CONTAINER_CLIP', at: 1280, path: '/invoices' },
  { bug: 'crushed-row', kind: 'GRID_ROW_CRUSH', at: 390 },
  { bug: 'uneven-cards', kind: 'PEER_ASYMMETRY', at: 1280, cleanAt: 390 },
  { bug: 'tiny-target', kind: 'TARGET_TOO_SMALL', at: 1280 },
  { bug: 'template-leak', kind: 'FORBIDDEN_TEXT', at: 1280 },
];

// These appear only while using the app, so a page audit cannot see them.
const FLOW_BUGS = [
  { bug: 'layout-shift', kind: 'DIFF:GAP_COLLAPSE', spec: 'invoices', states: ['Loaded', 'OverdueOnly'] },
  { bug: 'broken-wizard', kind: 'SEMANTIC_MISSING', spec: 'upgrade', states: ['Overview', 'ChoosePlan', 'Billing', 'PromoApplied'] },
  { bug: 'stuck-loading', kind: 'SEMANTIC_MISSING', spec: 'invoices', states: ['Loaded'] },
  { bug: 'missing-button', kind: 'ACTION_FAILED', spec: 'invoices', states: ['Loaded', 'InvoiceDetails', 'ReminderSent'] },
];

describe('Simulated regressions', { concurrency: 4 }, () => {
  for (const { bug, kind, at, cleanAt, open, waitFor, path = '/' } of LAYOUT_BUGS) {
    it(`?bug=${bug} is caught as ${kind}`, async () => {
      const page = await app.browser.newPage({ viewport: { width: at, height: 900 } });
      const kindsAt = async (width) =>
        (await auditPage(page, { ...auditOptions, viewports: [width] })).findings.map((f) => f.kind);

      const visit = async (url) => {
        await page.goto(url);
        if (waitFor) await page.getByText(waitFor).waitFor();
      };
      await visit(`${app.url}${path}`);
      assert.deepEqual(await kindsAt(at), [], 'clean without the bug');
      await visit(`${app.url}${path}?bug=${bug}`);
      if (open) await page.getByRole('button', { name: open }).click();
      assert.ok((await kindsAt(at)).includes(kind));
      if (cleanAt) assert.deepEqual(await kindsAt(cleanAt), [], `not visible at ${cleanAt}px`);
      await page.close();
    });
  }

  for (const { bug, kind, spec, states } of FLOW_BUGS) {
    it(`?bug=${bug} is caught as ${kind} in ${states.at(-1)}`, async () => {
      const ir = parseStateflowFile(specPath(spec));
      ir.baseUrl = app.url;
      ir.flows = [{ name: bug, states }];
      for (const state of Object.values(ir.states)) {
        for (const step of state.entry) if (step.url) step.url += `?bug=${bug}`;
      }
      const page = await app.browser.newPage();
      const result = await runStateflow(ir, createWebDriver({ page, isolate: true, actionTimeoutMs: 800 }), {
        hooks,
        strategy: 'explicit',
        viewports: [1280],
        assertTimeoutMs: 800,
        screenshotDir: resultsPath('bugs'),
      });
      await page.close();

      const failed = result.runs[0].steps.filter((step) => !step.ok);
      assert.deepEqual(failed.map((step) => step.state), [states.at(-1)], formatStateflowReport(result));
      assert.match(formatStateflowReport(result), new RegExp(kind === 'SEMANTIC_MISSING' ? 'SEMANTIC' : kind.replace('_FAILED', '')));
    });
  }
});
