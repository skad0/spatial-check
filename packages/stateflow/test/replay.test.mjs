// A recording must replay to the verdict the live run produced, in both engines.

import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import { formatHtmlReport, formatJunitXml, formatSarif, replayRecording } from '@spatial-check/core';
import { formatStateflowCompact, formatStateflowHtmlReport, formatStateflowJunitXml, formatStateflowReport, runStateflow } from '../src/index.mjs';
import { runStateflowCli } from '../src/cli.mjs';

const RUST_BIN = fileURLToPath(new URL('../../../target/release/spatial-check-core', import.meta.url));
const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'stateflow-replay-'));
after(() => fs.rmSync(tmpRoot, { recursive: true, force: true }));

function node(id, rect, extra = {}) {
  return { id, parentId: 'root', display: 'block', rect, isLeaf: true, textSnippet: '', ...extra };
}

/** Driver that shows `screens[0]` on reset and advances one screen per action. */
function screenDriver(...screens) {
  let index = 0;
  return {
    capabilities: { platform: 'web', geometryTier: 'tier2-full-layout' },
    async start() {},
    async stop() {},
    async reset() { index = 0; },
    async perform(step) { if (step.verb !== 'open') index++; },
    async observeSemantics() { return [{ role: 'heading', name: 'Home', text: 'Home', visible: true }]; },
    async observeGeometry() {
      return [{ viewportId: 'mobile-390', viewportWidthPx: 390, viewportHeightPx: 800, url: '', nodes: screens[index] }];
    },
    async screenshot(p) { return p; },
  };
}

const wide = [node('wide', { x: 0, y: 0, w: 900, h: 40 })];
const secret = [node('t', { x: 0, y: 0, w: 100, h: 20 }, { textSnippet: 'UNDEFINED user' })];
const tiny = [node('b', { x: 0, y: 0, w: 20, h: 20 }, { isInteractive: true })];
const stacked = (x, gap) => [node('a', { x: 0, y: 0, w: 100, h: 20 }), node('b', { x, y: 20 + gap, w: 100, h: 20 })];
const spec = (head, body = '  see "Home"\n') => `app T @ 390\n${head}state S (open "/"):\n${body}`;
const twoStates = (keep) => spec('', '  see "Home"\n  -> click "Next" => N\n') + `state N:\n  see "Home"\n  keep: ${keep}\n`;

const splitWord = [node('h', { x: 0, y: 0, w: 90, h: 80 }, { brokenWord: { word: 'Extraordinary', lines: 3 } })];

const CASES = [
  ['a warning does not fail', spec(''), [splitWord], true],
  ['clean run', spec(''), [secret], true],
  ['narrowed layout ignores a disabled rule', spec('always: layout: no-overlap\n'), [wide], true],
  ['layout failure', spec(''), [wide], false],
  ['tap >= failure', spec('always:\n  tap >= 24px\n'), [tiny], false],
  ['forbid keeps regex flags', spec('always:\n  forbid /undefined/i\n'), [secret], false],
  ['forbid literal is not a regex', spec('always:\n  forbid "UNDEFINED.user"\n'), [secret], true],
  ['per-state override', spec('always:\n  tap >= 24px\n', '  see "Home"\n  tap >= 10px\n'), [tiny], true],
  ['keep subset passes other drift', twoStates('gaps'), [stacked(0, 20), stacked(40, 20)], true],
  ['keep subset catches its own rule', twoStates('alignment'), [stacked(0, 20), stacked(40, 20)], false],
  ['semantic failure', spec('', '  see "Missing"\n'), [secret], false],
];

describe('Warnings in Stateflow', () => {
  it('are shown for steps that pass, apart from failures', async () => {
    const result = await runStateflow(spec('', '  see "Home"\n  -> click "Next" => N\n') + 'state N:\n  see "Home"\n', screenDriver(splitWord, wide));
    const text = formatStateflowReport(result);
    assert.match(text, /WARN \[smart-1\] -> S .*\n    - \[warning BROKEN_WORD@mobile-390\] The word "Extraordinary"/);
    assert.match(text, /FAIL \[smart-1\] -> N .*\n    - \[HORIZONTAL_OVERFLOW@/);
    const compact = JSON.parse(formatStateflowCompact(result));
    assert.deepEqual([compact.total, compact.failures.map((f) => f.k), compact.warningCount, compact.warnings.map((f) => f.k)], [1, ['HORIZONTAL_OVERFLOW'], 1, ['BROKEN_WORD']]);
    assert.match(formatStateflowHtmlReport(result), /badge-warn">1 warning\(s\)/);
    assert.match(formatStateflowJunitXml(result), /tests="2" failures="1"/);
  });
});

describe('Stateflow recordings replay to the live verdict', () => {
  for (const [name, source, screens, expected] of CASES) {
    it(name, async (t) => {
      const recordDir = path.join(tmpRoot, name.replace(/\W+/g, '-'));
      const live = await runStateflow(source, screenDriver(...screens), { recordDir, assertTimeoutMs: 0 });
      assert.equal(live.ok, expected, 'live');
      assert.equal(replayRecording(recordDir).ok, expected, 'JS replay');
      if (!fs.existsSync(RUST_BIN)) return t.diagnostic('Rust binary not built; JS replay only');
      const rust = JSON.parse(execFileSync(RUST_BIN, ['replay', recordDir], { encoding: 'utf8' }));
      assert.equal(rust.passed, expected, 'Rust replay');
    });
  }

  it('shows recorded semantic failures in every replay output', async () => {
    const recordDir = path.join(tmpRoot, 'reporters');
    await runStateflow(spec('', '  see "Missing"\n'), screenDriver(secret), { recordDir, assertTimeoutMs: 0 });
    const result = replayRecording(recordDir);
    assert.equal(result.totalFailures, 1);
    assert.match(formatJunitXml(result), /failures="1"[\s\S]*SEMANTIC_MISSING/);
    assert.match(formatHtmlReport(result), /SEMANTIC_MISSING/);
    assert.equal(JSON.parse(formatSarif(result)).runs[0].results[0].ruleId, 'SEMANTIC_MISSING');
    let out = '';
    const code = await runStateflowCli(['replay', recordDir], { stdout: { write: (s) => { out += s; } } });
    assert.equal(code, 1);
    assert.match(out, /1 recorded failure\(s\)[\s\S]*\[SEMANTIC_MISSING\] see "Missing"/);
  });
});
