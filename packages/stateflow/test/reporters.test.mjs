import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';

import { saveRecording } from '@spatial-check/core';
import {
  formatStateflowHtmlReport,
  formatStateflowJunitXml,
  formatStateflowSarif,
  parseStateflow,
  runStateflow,
  runStateflowCli,
} from '../src/index.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '../../..');
const journeySpec = path.join(repoRoot, 'examples/specs/journey.ui');
const stateflowCliEntry = path.resolve(__dirname, '../src/cli.mjs');

// Minimal valid 1x1 transparent PNG
const TINY_PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
  'base64',
);

function makeBuffer() {
  let buf = '';
  return {
    write(chunk) {
      buf += String(chunk);
    },
    text() {
      return buf;
    },
  };
}

describe('@spatial-check/stateflow HTML Visual Reporter (--html)', () => {
  it('renders coverage, Tier-1 skipped rules, shrunk fuzz repro, embedded PNG & safe missing-screenshot fallback', () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'stateflow-html-'));
    try {
      const pngPath = path.join(tmpDir, 'fail-shot.png');
      fs.writeFileSync(pngPath, TINY_PNG);

      const mockResult = {
        ok: false,
        app: 'CheckoutApp',
        strategy: 'fuzz',
        platform: 'android',
        geometryTier: 'tier1-bounds',
        stats: {
          coveredStates: 2,
          reachableStates: 3,
          coveredTransitions: 3,
          reachableTransitions: 4,
          resetCount: 1,
        },
        totalGeometryFindings: 1,
        totalSemanticFailures: 1,
        screenshotsCaptured: 2,
        durationMs: 42.5,
        runs: [
          {
            name: 'fuzz-1',
            entryState: 'Home',
            ok: false,
            durationMs: 42.5,
            skippedRules: [
              { rule: 'CONTAINER_CLIP', reason: 'unsupported by driver tier "tier1-bounds" (android)' },
              { rule: 'GRID_ROW_CRUSH', reason: 'unsupported by driver tier "tier1-bounds" (android)' },
            ],
            steps: [
              {
                state: 'Home',
                via: 'entry',
                ok: true,
                semantics: { ok: true, checkedCount: 1, failures: [] },
                audit: { ok: true, mode: 'audit', durationMs: 1, viewportsChecked: ['android-390'], findings: [] },
                skippedRules: [{ rule: 'CONTAINER_CLIP', reason: 'tier1' }],
              },
              {
                state: 'Broken',
                via: 'tap "Pay"',
                ok: false,
                semantics: {
                  ok: false,
                  checkedCount: 1,
                  failures: [{ kind: 'SEMANTIC_MISSING', message: 'see "Receipt" failed' }],
                },
                audit: {
                  ok: false,
                  mode: 'audit',
                  durationMs: 2,
                  viewportsChecked: ['android-390'],
                  findings: [
                    {
                      kind: 'HORIZONTAL_OVERFLOW',
                      severity: 'error',
                      viewportId: 'android-390',
                      nodeId: '#pay-btn',
                      message: 'overflew right edge by 40px',
                      metrics: { overflowRightPx: 40 },
                    },
                  ],
                },
                skippedRules: [],
                screenshotPath: pngPath,
              },
              {
                state: 'MissingShot',
                via: 'tap "Retry"',
                ok: false,
                semantics: { ok: true, checkedCount: 0, failures: [] },
                audit: { ok: true, mode: 'audit', durationMs: 1, viewportsChecked: ['android-390'], findings: [] },
                skippedRules: [],
                screenshotPath: path.join(tmpDir, 'does-not-exist.png'),
              },
            ],
          },
        ],
        shrunkRepro: {
          originalLength: 9,
          shrunkLength: 2,
          run: {
            entryState: 'Home',
            transitions: [{ id: 'Home->Broken#0', variant: 'tap "Pay"', to: 'Broken' }],
          },
        },
      };

      const html = formatStateflowHtmlReport(mockResult);
      assert.match(html, /^<!doctype html>/i);
      assert.match(html, /2 \/ 3 \(67%\)/);
      assert.match(html, /3 \/ 4 \(75%\)/);
      assert.match(html, /data-skipped-rules="1"/);
      assert.match(html, /CONTAINER_CLIP/);
      assert.match(html, /GRID_ROW_CRUSH/);
      assert.match(html, /data-shrunk-repro="1"/);
      assert.match(html, /shrunk 9 &rarr; 2 steps/);
      assert.match(html, /data:image\/png;base64,/);
      assert.match(html, /does-not-exist\.png/);
      assert.equal(/<script[^>]+src=/i.test(html), false);
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('escapes XSS strings and refuses unsafe javascript: screenshot links', () => {
    const xssResult = {
      ok: false,
      app: '<script>appXss()</script>',
      strategy: 'smart',
      platform: 'web',
      geometryTier: 'tier2-full-layout',
      stats: { coveredStates: 1, reachableStates: 1, coveredTransitions: 0, reachableTransitions: 0, resetCount: 0 },
      totalGeometryFindings: 1,
      totalSemanticFailures: 1,
      screenshotsCaptured: 1,
      durationMs: 5,
      runs: [
        {
          name: 'run-<img onerror=alert(1)>',
          entryState: 'S1',
          ok: false,
          durationMs: 5,
          skippedRules: [],
          steps: [
            {
              state: '<b>State</b>',
              via: 'click "<script>via()</script>"',
              ok: false,
              semantics: { ok: false, checkedCount: 1, failures: [{ kind: 'SEMANTIC_MISSING', message: '<script>sem()</script>' }] },
              audit: {
                ok: false,
                mode: 'audit',
                durationMs: 1,
                viewportsChecked: ['vp-1'],
                findings: [{ kind: 'FORBIDDEN_TEXT', severity: 'error', viewportId: 'vp-1', nodeId: '"><script>id()</script>', message: 'leaked <script>msg()</script>', metrics: {} }],
              },
              skippedRules: [],
              screenshotPath: 'javascript:alert(1)',
            },
          ],
        },
      ],
    };

    const html = formatStateflowHtmlReport(xssResult, { embedScreenshots: false });
    assert.equal(html.includes('<script>appXss()'), false);
    assert.equal(html.includes('<script>via()'), false);
    assert.equal(html.includes('<script>sem()'), false);
    assert.equal(html.includes('<script>id()'), false);
    assert.equal(html.includes('<script>msg()'), false);
    assert.equal(html.includes('href="javascript:'), false);
  });

  it('CLI stateflow run --html and stateflow replay --html write valid HTML preserving stdout & exit code', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'stateflow-cli-html-'));
    try {
      const runHtml = path.join(tmpDir, 'run.html');
      const replayHtml = path.join(tmpDir, 'replay.html');
      const recDir = path.join(tmpDir, 'rec');
      const shotDir = path.join(tmpDir, 'shots');

      const makeDriver = () => {
        let cur = 'Idle';
        return {
          capabilities: { platform: 'web', geometryTier: 'tier2-full-layout' },
          async start() {},
          async stop() {},
          async reset() { cur = 'Idle'; },
          async perform(step) {
            if (step.target?.text === 'Open broken menu') cur = 'BrokenMenu';
            else if (step.target?.text === 'Fix menu') cur = 'FixedMenu';
          },
          async observeSemantics() {
            const base = [
              { role: 'button', name: 'Open broken menu', text: 'Open broken menu', visible: true },
              { role: 'button', name: 'Fix menu', text: 'Fix menu', visible: true },
            ];
            if (cur !== 'Idle') {
              base.push(
                { role: 'menu', name: 'Action menu', text: '', visible: true },
                { role: 'menuitem', name: 'Rename', text: 'Rename', visible: true },
                { role: 'menuitem', name: 'Archive', text: 'Archive', visible: true },
                { role: 'menuitem', name: 'Delete', text: 'Delete', visible: true },
              );
            }
            return base;
          },
          async observeGeometry() {
            return [{
              viewportId: 'vp-390',
              viewportWidthPx: 390,
              viewportHeightPx: 900,
              nodes: cur === 'BrokenMenu'
                ? [{ id: '#overflow', parentId: null, tag: 'div', rect: { x: 0, y: 0, w: 500, h: 40 }, isLeaf: true }]
                : [{ id: '#ok', parentId: null, tag: 'div', rect: { x: 0, y: 0, w: 200, h: 40 }, isLeaf: true }],
            }];
          },
          async screenshot(outPath) {
            fs.mkdirSync(path.dirname(outPath), { recursive: true });
            fs.writeFileSync(outPath, TINY_PNG);
            return outPath;
          },
        };
      };

      const out = makeBuffer();
      const code = await runStateflowCli(
        ['run', journeySpec, '--screenshot-dir', shotDir, '--compact', '--html', runHtml],
        { stdout: out, stderr: makeBuffer(), createDriver: makeDriver },
      );
      assert.equal(code, 1);
      assert.equal(JSON.parse(out.text()).ok, false);
      const html = fs.readFileSync(runHtml, 'utf8');
      assert.match(html, /BrokenMenu/);
      assert.match(html, /data:image\/png;base64,/);

      // replay --html
      saveRecording(recDir, {
        name: 'sf-replay',
        steps: [
          {
            name: 'step-a',
            snapshots: [{ viewportId: 'vp-390', viewportWidthPx: 390, viewportHeightPx: 900, nodes: [] }],
          },
        ],
      });
      const repOut = makeBuffer();
      assert.equal(
        await runStateflowCli(['replay', recDir, '--compact', '--html', replayHtml], { stdout: repOut, stderr: makeBuffer() }),
        0,
      );
      assert.equal(JSON.parse(repOut.text()).ok, true);
      assert.match(fs.readFileSync(replayHtml, 'utf8'), /sf-replay/);
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});

describe('@spatial-check/stateflow JUnit XML Reporter (--junit)', () => {
  it('emits <testsuite> with step <testcase>, semantic/geometry/diff <failure>, screenshot/repro & Tier-1 <skipped>', () => {
    const result = {
      ok: false,
      app: 'Checkout & Cart <v1>',
      strategy: 'fuzz',
      platform: 'android',
      geometryTier: 'tier1-bounds',
      durationMs: 125,
      runs: [
        {
          name: 'fuzz-1',
          entryState: 'Home',
          ok: false,
          skippedRules: [
            { rule: 'CONTAINER_CLIP', reason: 'unsupported by driver tier "tier1-bounds" (android)' },
            { rule: 'GRID_ROW_CRUSH', reason: 'unsupported by driver tier "tier1-bounds" (android)' },
          ],
          steps: [
            {
              state: 'Home',
              via: 'entry',
              ok: true,
              semantics: { ok: true, checkedCount: 1, failures: [] },
              audit: { ok: true, mode: 'audit', durationMs: 10, viewportsChecked: ['android-390'], findings: [] },
              skippedRules: [],
            },
            {
              state: 'PayModal',
              via: 'tap "Pay & Go"',
              ok: false,
              semantics: {
                ok: false,
                checkedCount: 1,
                failures: [{ kind: 'SEMANTIC_MISSING', message: 'see "Total" failed\x00' }],
              },
              audit: {
                ok: false,
                mode: 'audit',
                durationMs: 15,
                viewportsChecked: ['android-390'],
                findings: [
                  {
                    kind: 'HORIZONTAL_OVERFLOW',
                    severity: 'error',
                    viewportId: 'android-390',
                    nodeId: '#pay',
                    message: 'overflow 24px',
                    metrics: { overflowRightPx: 24 },
                  },
                ],
              },
              diff: {
                ok: false,
                mode: 'diff',
                durationMs: 5,
                viewportsChecked: ['android-390'],
                findings: [
                  {
                    kind: 'ALIGNMENT_DRIFT',
                    severity: 'error',
                    viewportId: 'android-390',
                    nodeId: '#row-1',
                    message: 'drifted 6px',
                    metrics: { driftPx: 6 },
                  },
                ],
              },
              screenshotPath: 'shots/pay-fail.png',
              skippedRules: [],
            },
          ],
        },
      ],
      shrunkRepro: {
        originalLength: 7,
        shrunkLength: 2,
        run: {
          entryState: 'Home',
          transitions: [{ id: 'Home->PayModal#0', variant: 'tap "Pay & Go"', to: 'PayModal' }],
        },
      },
    };

    const xml = formatStateflowJunitXml(result);
    assert.ok(xml.startsWith('<?xml version="1.0" encoding="UTF-8"?>\n'));
    assert.equal(/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/.test(xml), false);
    // 2 steps + 2 skipped rules = 4 tests, 1 failed testcase, 2 skipped testcases
    assert.match(
      xml,
      /<testsuite name="Checkout &amp; Cart &lt;v1&gt;" tests="4" failures="1" errors="0" skipped="2" time="0\.125">/,
    );
    assert.match(xml, /<testcase classname="fuzz-1" name="Home \(via: entry\)" time="0\.010" \/>/);
    assert.match(xml, /<testcase classname="fuzz-1" name="PayModal \(via: tap &quot;Pay &amp; Go&quot;\)" time="0\.020">/);
    assert.match(xml, /<failure type="SEMANTIC_MISSING"/);
    assert.match(xml, /<failure type="HORIZONTAL_OVERFLOW"/);
    assert.match(xml, /<failure type="DIFF:ALIGNMENT_DRIFT"/);
    assert.match(xml, /Screenshot: shots\/pay-fail\.png/);
    assert.match(xml, /Minimal repro \(shrunk 7 -&gt; 2 steps\)/);
    assert.match(xml, /<testcase classname="fuzz-1" name="rule:CONTAINER_CLIP" time="0\.000">\n      <skipped message="unsupported by driver tier &quot;tier1-bounds&quot; \(android\)" \/>/);
    assert.match(xml, /<testcase classname="fuzz-1" name="rule:GRID_ROW_CRUSH" time="0\.000">/);
  });

  it('CLI stateflow run --junit and stateflow replay --junit preserve stdout & exit codes', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'stateflow-cli-junit-'));
    try {
      const runXml = path.join(tmpDir, 'run.xml');
      const replayXml = path.join(tmpDir, 'replay.xml');
      const recDir = path.join(tmpDir, 'rec');

      const makeTier1Driver = () => {
        let cur = 'Idle';
        return {
          capabilities: { platform: 'android', geometryTier: 'tier1-bounds' },
          async start() {},
          async stop() {},
          async reset() { cur = 'Idle'; },
          async perform(step) {
            if (step.target?.text === 'Open broken menu') cur = 'BrokenMenu';
            else if (step.target?.text === 'Fix menu') cur = 'FixedMenu';
          },
          async observeSemantics() {
            const base = [
              { role: 'button', name: 'Open broken menu', text: 'Open broken menu', visible: true },
              { role: 'button', name: 'Fix menu', text: 'Fix menu', visible: true },
            ];
            if (cur !== 'Idle') {
              base.push(
                { role: 'menu', name: 'Action menu', text: '', visible: true },
                { role: 'menuitem', name: 'Rename', text: 'Rename', visible: true },
                { role: 'menuitem', name: 'Archive', text: 'Archive', visible: true },
                { role: 'menuitem', name: 'Delete', text: 'Delete', visible: true },
              );
            }
            return base;
          },
          async observeGeometry() {
            return [{ viewportId: 'android-390', viewportWidthPx: 390, viewportHeightPx: 844, nodes: [] }];
          },
          async screenshot(p) { return p; },
        };
      };

      const runOut = makeBuffer();
      const code = await runStateflowCli(
        ['run', journeySpec, '--compact', '--junit', runXml],
        { stdout: runOut, stderr: makeBuffer(), createDriver: makeTier1Driver },
      );
      assert.equal(code, 0);
      assert.equal(JSON.parse(runOut.text()).ok, true);
      const xml = fs.readFileSync(runXml, 'utf8');
      assert.match(xml, /<skipped message="unsupported by driver tier &quot;tier1-bounds&quot; \(android\)" \/>/);

      saveRecording(recDir, {
        name: 'sf-junit-replay',
        steps: [{ name: 's1', snapshots: [{ viewportId: 'vp-390', viewportWidthPx: 390, viewportHeightPx: 844, nodes: [] }] }],
      });
      const repOut = makeBuffer();
      assert.equal(
        await runStateflowCli(['replay', recDir, '--compact', '--junit', replayXml], { stdout: repOut, stderr: makeBuffer() }),
        0,
      );
      assert.match(fs.readFileSync(replayXml, 'utf8'), /sf-junit-replay:s1/);

      assert.equal(
        await runStateflowCli(['replay', recDir, '--junit'], { stdout: makeBuffer(), stderr: makeBuffer() }),
        2,
      );
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});

describe('@spatial-check/stateflow SARIF 2.1.0 Reporter (--sarif)', () => {
  it('maps semantic, geometry & diff failures to exact .ui spec lines with deterministic SHA-256 fingerprints', async () => {
    const specSource = [
      'app Checkout @ 390',
      'base "http://mock"',
      'state Idle:',
      '  entry: open "/"',
      '  see "Order summary"',
      '  not see "Fatal error"',
      '  -> click "Open" => Broken',
      'state Broken:',
      '  see "Panel"',
      '  keep: alignment',
    ].join('\n');

    const ir = parseStateflow(specSource, { sourceFile: 'specs/checkout.ui' });
    assert.equal(ir.states.Idle.line, 3);
    assert.deepEqual(ir.states.Idle.assertionLines, [5, 6]);
    assert.equal(ir.states.Broken.line, 8);
    assert.deepEqual(ir.states.Broken.assertionLines, [9]);

    let cur = 'Idle';
    const driver = {
      capabilities: { platform: 'web', geometryTier: 'tier2-full-layout' },
      async start() {},
      async stop() {},
      async reset() { cur = 'Idle'; },
      async perform(step) {
        if (step.target?.text === 'Open') cur = 'Broken';
      },
      async observeSemantics() {
        // Idle: missing "Order summary" AND unexpectedly sees "Fatal error"
        if (cur === 'Idle') return [{ role: 'heading', name: 'Fatal error', text: 'Fatal error', visible: true }];
        return [{ role: 'heading', name: 'Panel', text: 'Panel', visible: true }];
      },
      async observeGeometry() {
        const nodes = cur === 'Idle'
          ? [
              { id: '#h', parentId: '#box', tag: 'h1', rect: { x: 20, y: 10, w: 120, h: 30 }, isLeaf: true },
              { id: '#btn', parentId: '#box', tag: 'button', rect: { x: 20, y: 50, w: 120, h: 40 }, isLeaf: true },
            ]
          : [
              { id: '#h', parentId: '#box', tag: 'h1', rect: { x: 20, y: 10, w: 120, h: 30 }, isLeaf: true },
              { id: '#btn', parentId: '#box', tag: 'button', rect: { x: 35, y: 50, w: 420, h: 40 }, isLeaf: true },
            ];
        return [{ viewportId: 'vp-390', viewportWidthPx: 390, viewportHeightPx: 844, nodes }];
      },
      async screenshot(p) { return p; },
    };

    const runResult = await runStateflow(ir, driver, { strategy: 'smart', assertTimeoutMs: 0 });
    assert.equal(runResult.ok, false);

    const sarif1 = JSON.parse(formatStateflowSarif(runResult, { ir, specPath: 'specs/checkout.ui' }));
    const sarif2 = JSON.parse(formatStateflowSarif(runResult, { ir, specPath: 'specs/checkout.ui' }));

    assert.equal(sarif1.$schema, 'https://json.schemastore.org/sarif-2.1.0.json');
    assert.equal(sarif1.version, '2.1.0');
    const driverMeta = sarif1.runs[0].tool.driver;
    assert.equal(driverMeta.name, 'stateflow');
    assert.match(driverMeta.version, /^\d+\.\d+\.\d+/);

    const ruleIds = new Set(driverMeta.rules.map((r) => r.id));
    assert.ok(ruleIds.has('SEMANTIC_MISSING'));
    assert.ok(ruleIds.has('SEMANTIC_UNEXPECTED'));
    assert.ok(ruleIds.has('HORIZONTAL_OVERFLOW'));
    assert.ok(ruleIds.has('DIFF:ALIGNMENT_DRIFT'));

    const results = sarif1.runs[0].results;
    const semMissing = results.find((r) => r.ruleId === 'SEMANTIC_MISSING');
    const semUnexpected = results.find((r) => r.ruleId === 'SEMANTIC_UNEXPECTED');
    const geoOverflow = results.find((r) => r.ruleId === 'HORIZONTAL_OVERFLOW');
    const diffDrift = results.find((r) => r.ruleId === 'DIFF:ALIGNMENT_DRIFT');

    assert.ok(semMissing);
    assert.equal(semMissing.locations[0].physicalLocation.artifactLocation.uri, 'specs/checkout.ui');
    assert.equal(semMissing.locations[0].physicalLocation.region.startLine, 5);

    assert.ok(semUnexpected);
    assert.equal(semUnexpected.locations[0].physicalLocation.region.startLine, 6);

    assert.ok(geoOverflow);
    assert.equal(geoOverflow.locations[0].physicalLocation.region.startLine, 8);
    assert.equal(geoOverflow.properties.viewportId, 'vp-390');
    assert.ok(geoOverflow.properties.screenshotPath);

    assert.ok(diffDrift);
    assert.equal(diffDrift.locations[0].physicalLocation.region.startLine, 8);

    // Every result ruleId matches rules[ruleIndex].id and has deterministic SHA-256 fingerprint
    for (let i = 0; i < results.length; i++) {
      assert.equal(driverMeta.rules[results[i].ruleIndex].id, results[i].ruleId);
      assert.match(results[i].partialFingerprints.primaryLocationLineHash, /^[0-9a-f]{64}$/);
      assert.equal(
        results[i].partialFingerprints.primaryLocationLineHash,
        sarif2.runs[0].results[i].partialFingerprints.primaryLocationLineHash,
      );
    }
  });

  it('CLI stateflow run & replay support combined --compact --html --junit --sarif', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'stateflow-cli-sarif-'));
    try {
      const htmlPath = path.join(tmpDir, 'run.html');
      const junitPath = path.join(tmpDir, 'run.xml');
      const sarifPath = path.join(tmpDir, 'run.sarif');
      const replaySarif = path.join(tmpDir, 'replay.sarif');
      const recDir = path.join(tmpDir, 'rec');

      const makeDriver = () => {
        let cur = 'Idle';
        return {
          capabilities: { platform: 'web', geometryTier: 'tier2-full-layout' },
          async start() {},
          async stop() {},
          async reset() { cur = 'Idle'; },
          async perform(step) {
            if (step.target?.text === 'Open broken menu') cur = 'BrokenMenu';
            else if (step.target?.text === 'Fix menu') cur = 'FixedMenu';
          },
          async observeSemantics() {
            const base = [
              { role: 'button', name: 'Open broken menu', text: 'Open broken menu', visible: true },
              { role: 'button', name: 'Fix menu', text: 'Fix menu', visible: true },
            ];
            if (cur !== 'Idle') {
              base.push(
                { role: 'menu', name: 'Action menu', text: '', visible: true },
                { role: 'menuitem', name: 'Rename', text: 'Rename', visible: true },
                { role: 'menuitem', name: 'Archive', text: 'Archive', visible: true },
                { role: 'menuitem', name: 'Delete', text: 'Delete', visible: true },
              );
            }
            return base;
          },
          async observeGeometry() {
            return [{
              viewportId: 'vp-390',
              viewportWidthPx: 390,
              viewportHeightPx: 900,
              nodes: cur === 'BrokenMenu'
                ? [{ id: '#wide-menu', parentId: null, tag: 'div', rect: { x: 0, y: 0, w: 480, h: 40 }, isLeaf: true }]
                : [{ id: '#ok', parentId: null, tag: 'div', rect: { x: 0, y: 0, w: 200, h: 40 }, isLeaf: true }],
            }];
          },
          async screenshot(p) { return p; },
        };
      };

      const out = makeBuffer();
      const code = await runStateflowCli(
        ['run', journeySpec, '--compact', '--html', htmlPath, '--junit', junitPath, '--sarif', sarifPath],
        { stdout: out, stderr: makeBuffer(), createDriver: makeDriver },
      );
      assert.equal(code, 1);
      assert.equal(JSON.parse(out.text()).ok, false);
      assert.ok(fs.existsSync(htmlPath));
      assert.ok(fs.existsSync(junitPath));
      const parsed = JSON.parse(fs.readFileSync(sarifPath, 'utf8'));
      assert.equal(parsed.version, '2.1.0');
      assert.ok(parsed.runs[0].results.some((r) => r.ruleId === 'HORIZONTAL_OVERFLOW'));
      assert.match(parsed.runs[0].results[0].locations[0].physicalLocation.artifactLocation.uri, /journey\.ui$/);

      saveRecording(recDir, {
        name: 'sf-sarif-replay',
        steps: [
          {
            name: 's1',
            snapshots: [{ viewportId: 'vp-390', viewportWidthPx: 390, viewportHeightPx: 900, nodes: [{ id: '#x', parentId: null, tag: 'div', rect: { x: 0, y: 0, w: 500, h: 40 }, isLeaf: true }] }],
          },
        ],
      });
      assert.equal(
        await runStateflowCli(['replay', recDir, '--compact', '--sarif', replaySarif], { stdout: makeBuffer(), stderr: makeBuffer() }),
        1,
      );
      const repSarif = JSON.parse(fs.readFileSync(replaySarif, 'utf8'));
      assert.equal(repSarif.runs[0].tool.driver.name, 'stateflow');
      assert.equal(repSarif.runs[0].results[0].ruleId, 'HORIZONTAL_OVERFLOW');

      assert.equal(
        await runStateflowCli(['replay', recDir, '--sarif'], { stdout: makeBuffer(), stderr: makeBuffer() }),
        2,
      );
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});

describe('@spatial-check/stateflow Reporters — Stress, Cleanup & Symlinked Bin', () => {
  it('formats 25-step multi-run Stateflow reports rapidly across HTML, JUnit & SARIF and closes driver if start() throws', async () => {
    // 1. Driver cleanup if start() fails midway
    let stopCalled = false;
    const failingDriver = {
      capabilities: { platform: 'web', geometryTier: 'tier2-full-layout' },
      async start() { throw new Error('start boom'); },
      async stop() { stopCalled = true; },
      async reset() {},
      async perform() {},
      async observeSemantics() { return []; },
      async observeGeometry() { return []; },
      async screenshot(p) { return p; },
    };
    await assert.rejects(
      () => runStateflow('app Cleanup @ 390\nstate A:\n  see "Hi"\n', failingDriver),
      /start boom/,
    );
    assert.equal(stopCalled, true, 'driver.stop() must run in finally even if driver.start() throws');

    // 2. Stress benchmark on 25-step run with findings
    const steps = [];
    for (let i = 0; i < 25; i++) {
      const fail = i % 5 === 0;
      steps.push({
        state: `State${i}`,
        via: i === 0 ? 'entry' : `click "Step ${i}"`,
        ok: !fail,
        semantics: {
          ok: !fail,
          checkedCount: 2,
          failures: fail ? [{ kind: 'SEMANTIC_MISSING', message: `missing text in State${i}` }] : [],
        },
        audit: {
          ok: !fail,
          mode: 'audit',
          durationMs: 2.5,
          viewportsChecked: ['desktop-1280', 'mobile-390'],
          findings: fail
            ? [
                {
                  kind: 'HORIZONTAL_OVERFLOW',
                  severity: 'error',
                  viewportId: 'mobile-390',
                  nodeId: `#btn-${i}`,
                  message: `overflow in State${i}`,
                  metrics: { overflowRightPx: 32 },
                },
              ]
            : [],
        },
        skippedRules: [],
      });
    }
    const bigResult = {
      ok: false,
      app: 'StressApp',
      strategy: 'smart',
      platform: 'web',
      geometryTier: 'tier2-full-layout',
      stats: { coveredStates: 25, reachableStates: 25, coveredTransitions: 24, reachableTransitions: 24, resetCount: 0 },
      totalGeometryFindings: 5,
      totalSemanticFailures: 5,
      screenshotsCaptured: 0,
      durationMs: 95,
      runs: [{ name: 'run-1', entryState: 'State0', ok: false, durationMs: 95, skippedRules: [], steps }],
    };

    const t0 = performance.now();
    const html = formatStateflowHtmlReport(bigResult);
    const xml = formatStateflowJunitXml(bigResult);
    const sarifStr = formatStateflowSarif(bigResult, { specPath: 'stress.ui' });
    const elapsedMs = performance.now() - t0;

    assert.ok(elapsedMs < 500, `Expected 25-step Stateflow reporting < 500ms, got ${elapsedMs.toFixed(1)}ms`);
    assert.match(html, /State24/);
    assert.match(xml, /tests="25" failures="5"/);
    const sarif = JSON.parse(sarifStr);
    assert.equal(sarif.runs[0].results.length, 10);
  });

  it('executes via symlinked bin path with --flag=value combined --html --junit --sarif', () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'stateflow-symlink-reporters-'));
    try {
      const recDir = path.join(tmpDir, 'rec');
      const linkBin = path.join(tmpDir, 'stateflow');
      fs.symlinkSync(stateflowCliEntry, linkBin);

      saveRecording(recDir, {
        name: 'sf-symlink',
        steps: [{ name: 'initial', snapshots: [{ viewportId: 'vp-390', viewportWidthPx: 390, viewportHeightPx: 900, nodes: [] }] }],
      });

      const htmlOut = path.join(tmpDir, 'sf.html');
      const xmlOut = path.join(tmpDir, 'sf.xml');
      const sarifOut = path.join(tmpDir, 'sf.sarif');

      const stdout = execFileSync(
        process.execPath,
        [linkBin, 'replay', recDir, '--compact', `--html=${htmlOut}`, `--junit=${xmlOut}`, `--sarif=${sarifOut}`],
        { encoding: 'utf8' },
      );
      assert.equal(JSON.parse(stdout).ok, true);
      assert.match(fs.readFileSync(htmlOut, 'utf8'), /sf-symlink/);
      assert.match(fs.readFileSync(xmlOut, 'utf8'), /sf-symlink:initial/);
      assert.equal(JSON.parse(fs.readFileSync(sarifOut, 'utf8')).version, '2.1.0');
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});
