// Runs every .ui spec against the built app, writes CI reports, and replays the recordings offline.

import assert from 'node:assert/strict';
import fs from 'node:fs';
import { describe, it } from 'node:test';
import { replayRecording } from '@spatial-check/core';
import { createWebDriver } from '@spatial-check/driver-web';
import {
  formatStateflowHtmlReport,
  formatStateflowJunitXml,
  formatStateflowReport,
  formatStateflowSarif,
  parseStateflowFile,
  runStateflow,
} from '@spatial-check/stateflow';
import { resultsPath, specPath, useApp } from './support.mjs';
import hooks from './ui/workspace.hooks.mjs';

const app = useApp();

describe('Stateflow specs', { concurrency: 6 }, () => {
  for (const name of ['workspace', 'upgrade', 'team', 'invoices', 'settings', 'mobile-nav']) {
    it(`${name}.ui passes, reaches every state and transition, and replays offline`, async () => {
      const ir = parseStateflowFile(specPath(name));
      ir.baseUrl = app.url;
      const out = (file) => resultsPath(name, file);
      fs.rmSync(resultsPath(name), { recursive: true, force: true });

      // A shared browser is faster than one per spec; `isolate` still gives each run clean storage.
      const page = await app.browser.newPage();
      const result = await runStateflow(ir, createWebDriver({ page, isolate: true }), {
        hooks,
        recordDir: out('recording'),
        screenshotDir: out('screenshots'),
      });
      await page.close();

      fs.writeFileSync(out('report.html'), formatStateflowHtmlReport(result, { ir }));
      fs.writeFileSync(out('junit.xml'), formatStateflowJunitXml(result));
      fs.writeFileSync(out('results.sarif'), formatStateflowSarif(result, { ir, specPath: specPath(name) }));

      assert.equal(result.ok, true, formatStateflowReport(result));
      assert.equal(result.stats.coveredStates, result.stats.totalStates);
      assert.equal(result.stats.coveredTransitions, result.stats.totalTransitions);
      assert.equal(replayRecording(out('recording')).ok, true);
    });
  }

  it('survives a random walk', async () => {
    const ir = parseStateflowFile(specPath('invoices'));
    ir.baseUrl = app.url;
    const page = await app.browser.newPage();
    const result = await runStateflow(ir, createWebDriver({ page, isolate: true }), {
      hooks,
      strategy: 'fuzz',
      steps: 15,
      seed: 7,
      viewports: [390],
      screenshotDir: resultsPath('fuzz'),
    });
    await page.close();
    assert.equal(result.ok, true, formatStateflowReport(result));
  });
});
