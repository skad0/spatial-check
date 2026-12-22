// An action that cannot be performed is a reported failure, not a crash.

import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, describe, it } from 'node:test';
import { replayRecording } from '@spatial-check/core';
import {
  formatStateflowCompact,
  formatStateflowHtmlReport,
  formatStateflowJunitXml,
  formatStateflowReport,
  formatStateflowSarif,
  parseStateflow,
  runStateflow,
} from '../src/index.mjs';

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'stateflow-action-'));
after(() => fs.rmSync(tmpDir, { recursive: true, force: true }));

const SPEC = `app T @ 390
state Home (open "/"):
  see "Home"
  -> click "Broken" => Lost
  -> click "Menu" => Menu
state Lost:
  -> click "Deep" => Deeper
state Deeper:
state Menu:
  see "Home"
  -> click "Back" => Home
`;

function driver({ broken = ['Broken'], failReset = false } = {}) {
  const performed = [];
  return {
    performed,
    capabilities: { platform: 'web', geometryTier: 'tier2-full-layout' },
    async start() {},
    async stop() {},
    async reset() { if (failReset) throw new Error('net::ERR_CONNECTION_REFUSED'); },
    async perform(step) {
      performed.push(step.target?.text);
      if (broken.includes(step.target?.text)) throw new Error('locator.click: Timeout 10000ms exceeded.\nCall log:\n  - waiting');
    },
    async observeSemantics() { return [{ role: 'heading', name: 'Home', text: 'Home' }]; },
    async observeGeometry() { return [{ viewportId: 'v', viewportWidthPx: 390, viewportHeightPx: 800, nodes: [] }]; },
    async screenshot() { throw new Error('page crashed'); },
  };
}

describe('Failed actions', () => {
  it('fails the unreached state, keeps testing the rest, and reports only real coverage', async () => {
    const d = driver();
    const result = await runStateflow(SPEC, d);
    assert.equal(result.ok, false);
    assert.equal(result.totalActionFailures, 1);
    const failed = result.runs.flatMap((r) => r.steps).filter((s) => !s.ok);
    assert.deepEqual(failed.map((s) => [s.state, s.actionError.message]), [
      ['Lost', 'click "Broken" failed: locator.click: Timeout 10000ms exceeded.'],
    ]);
    assert.ok(d.performed.includes('Menu') && d.performed.includes('Back'), 'independent transitions still run');
    assert.equal(d.performed.filter((t) => t === 'Broken').length, 1, 'the broken action is not retried');
    assert.equal(result.stats.coveredStates, 2);
    assert.equal(result.stats.reachableStates, 4);
    assert.equal(result.stats.coveredTransitions, 2);
    assert.equal(new Set(result.runs.map((r) => r.name)).size, result.runs.length, 'run names stay unique');
  });

  it('names the action in every report, on its .ui line, and in the recording', async () => {
    const ir = parseStateflow(SPEC);
    const recordDir = path.join(tmpDir, 'rec');
    const result = await runStateflow(ir, driver(), { recordDir });
    const needle = /click (?:"|&quot;|\\")Broken(?:"|&quot;|\\") failed/;
    assert.match(formatStateflowReport(result), /\[ACTION\] click "Broken" failed/);
    assert.equal(JSON.parse(formatStateflowCompact(result)).failures[0].k, 'ACTION_FAILED');
    assert.match(formatStateflowHtmlReport(result, { ir }), needle);
    assert.match(formatStateflowJunitXml(result), /<failure type="ACTION_FAILED"/);
    const [sarif] = JSON.parse(formatStateflowSarif(result, { ir })).runs[0].results;
    assert.equal(sarif.ruleId, 'ACTION_FAILED');
    assert.equal(sarif.locations[0].physicalLocation.region.startLine, 4);
    assert.equal(replayRecording(recordDir).ok, false);
  });

  it('reports an unreachable app as a failed entry state', async () => {
    const result = await runStateflow(SPEC, driver({ failReset: true }));
    assert.equal(result.ok, false);
    assert.equal(result.runs.length, 1);
    assert.match(result.runs[0].steps[0].actionError.message, /ERR_CONNECTION_REFUSED/);
    assert.equal(result.stats.coveredStates, 0);
  });

  it('shrinks a fuzz trace that ends in a failed action', async () => {
    const result = await runStateflow(SPEC, driver(), { strategy: 'fuzz', steps: 12, seed: 3 });
    assert.equal(result.ok, false);
    assert.equal(result.shrunkRepro.run.transitions.at(-1).steps[0].target.text, 'Broken');
    assert.equal(result.shrunkRepro.shrunkLength, 1);
  });

  it('rejects a missing hook before starting the driver', async () => {
    const d = { ...driver(), start: async () => assert.fail('must not start') };
    await assert.rejects(runStateflow('app T\nstate S:\n  entry: do seed()\n', d), /Missing companion hook "seed\(\)"/);
  });
});

describe('An app that cannot be looked at', () => {
  const driver = (over) => ({
    opened: [],
    capabilities: { platform: 'android', geometryTier: 'tier1-bounds' },
    async start() {}, async stop() {}, async perform() {},
    async reset(url) { this.opened.push(url); },
    async observeSemantics() { return [{ role: 'heading', name: 'Home', text: 'Home' }]; },
    async observeGeometry() { return []; },
    async screenshot(p) { return p; },
    ...over,
  });
  const spec = 'app T\nbase "shop://"\nstate A (open "/cart"):\n  see "Home"\n  -> click "Next" => B\nstate B:\n  see "Home"\n';
  const run = (d, source = spec) => runStateflow(source, d, { assertTimeoutMs: 50 });

  it('is looked at again, and is a failed step if that does not help', async () => {
    let calls = 0;
    const flaky = driver({ async observeSemantics() { if (++calls % 2) throw new Error('context destroyed'); return [{ text: 'Home' }]; } });
    assert.equal((await runStateflow(spec, flaky)).ok, true);

    const result = await run(driver({ async observeGeometry() { throw new Error('dump failed'); } }));
    assert.equal(result.ok, false);
    assert.deepEqual(result.runs[0].steps.map((s) => s.actionError.message), ['check A failed: dump failed']);
    assert.deepEqual([result.stats.coveredStates, result.totalActionFailures], [0, 1]);
  });

  it('keeps the results when a screenshot fails', async () => {
    const result = await run(driver({ async screenshot() { throw new Error('ECONNREFUSED'); } }), spec.replace('see "Home"', 'see "Missing"'));
    assert.match(result.runs[0].steps[0].semantics.failures[0].message, /Missing/);
  });

  it('is opened at a deep link made from a bare scheme', async () => {
    const d = driver();
    await run(d);
    assert.equal(d.opened[0], 'shop://cart');
  });
});
