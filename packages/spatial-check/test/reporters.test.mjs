import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';

import {
  audit,
  diff,
  formatHtmlReport,
  formatJunitXml,
  formatSarif,
  saveRecording,
} from '../src/index.mjs';
import { runCli } from '../src/cli.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const cliEntry = path.resolve(__dirname, '../src/cli.mjs');

function makeBufferStream() {
  let out = '';
  return {
    write(chunk) {
      out += String(chunk);
    },
    text() {
      return out;
    },
  };
}

function makeFakeBrowser(nodesByWidth) {
  return async () => ({
    async newPage() {
      let currentUrl = 'about:blank';
      let currentVp = { width: 1280, height: 900 };
      return {
        viewportSize: () => currentVp,
        async setViewportSize(vp) {
          currentVp = vp;
        },
        async goto(url) {
          currentUrl = url;
        },
        async evaluate(_fn, arg) {
          if (arg === undefined) return;
          const w = arg.viewportWidthPx;
          return {
            viewportId: arg.viewportId,
            viewportWidthPx: w,
            viewportHeightPx: arg.viewportHeightPx,
            url: currentUrl,
            nodes: nodesByWidth(w),
          };
        },
      };
    },
    async close() {},
  });
}

describe('@spatial-check/core HTML Visual Reporter (--html)', () => {
  it('renders self-contained offline HTML with SVG wireframe overlays for overflow, overlap & clip', () => {
    const snap = {
      viewportId: 'mobile-390',
      viewportWidthPx: 390,
      viewportHeightPx: 844,
      url: 'https://example.com/checkout',
      nodes: [
        {
          id: '#card',
          parentId: null,
          tag: 'div',
          rect: { x: 10, y: 10, w: 300, h: 120 },
          overflow: 'hidden',
          overflowX: 'hidden',
          overflowY: 'hidden',
          scrollWidth: 360,
          clientWidth: 300,
          scrollHeight: 120,
          clientHeight: 120,
          isLeaf: false,
        },
        {
          id: '#wide-cta',
          parentId: null,
          tag: 'button',
          rect: { x: 20, y: 200, w: 420, h: 44 },
          isLeaf: true,
          textSnippet: 'Checkout now',
        },
        {
          id: '#btn-a',
          parentId: '#bar',
          tag: 'button',
          rect: { x: 10, y: 300, w: 120, h: 40 },
          isLeaf: true,
          textSnippet: 'Save',
        },
        {
          id: '#btn-b',
          parentId: '#bar',
          tag: 'button',
          rect: { x: 90, y: 310, w: 120, h: 40 },
          isLeaf: true,
          textSnippet: 'Cancel',
        },
      ],
    };

    const report = audit([snap]);
    assert.equal(report.ok, false);

    const html = formatHtmlReport(report, { snapshots: [snap], title: 'Checkout Visual Check' });
    assert.match(html, /^<!doctype html>/i);
    assert.match(html, /Checkout Visual Check/);
    assert.match(html, /class="wireframe-svg"/);
    assert.match(html, /viewport 390×844/);
    assert.match(html, /Overlap region/);
    assert.match(html, /Horizontal overflow beyond 390px/);
    assert.match(html, /Clipped region \[CONTAINER_CLIP\]/);
    // Zero external CDN requests
    assert.equal(/<script[^>]+src=/i.test(html), false);
    assert.equal(/<link[^>]+href=/i.test(html), false);
  });

  it('strictly HTML-escapes XSS payloads in nodeId, textSnippet, url, message & title', () => {
    const xssNodeId = '"><script>alert("xss-id")</script><img src=x onerror=alert(1)>';
    const xssSnippet = '<script>evil()</script> & `backticks`';
    const xssUrl = 'https://evil.example/?q="><script>alert(2)</script>';
    const snap = {
      viewportId: 'vp-<script>bad</script>',
      viewportWidthPx: 390,
      viewportHeightPx: 800,
      url: xssUrl,
      nodes: [
        {
          id: xssNodeId,
          parentId: null,
          tag: 'div',
          rect: { x: 10, y: 10, w: 500, h: 40 },
          isLeaf: true,
          textSnippet: xssSnippet,
        },
      ],
    };

    const report = audit([snap]);
    const html = formatHtmlReport(report, { snapshots: [snap], title: '<script>titleXss()</script>' });

    assert.equal(html.includes('<script>alert('), false);
    assert.equal(html.includes('<script>evil()'), false);
    assert.equal(html.includes('<script>titleXss()'), false);
    assert.equal(html.includes('<script>bad</script>'), false);
    assert.equal(html.includes('<img src=x onerror='), false);
    assert.ok(html.includes('&lt;script&gt;alert(&quot;xss-id&quot;)&lt;/script&gt;'));
  });

  it('handles empty snapshots / 0 findings and caps large SVG wireframes while keeping failing nodes', () => {
    const emptySnap = { viewportId: 'empty-1280', viewportWidthPx: 1280, viewportHeightPx: 900, nodes: [] };
    const cleanReport = audit([emptySnap]);
    const cleanHtml = formatHtmlReport(cleanReport, { snapshots: [emptySnap] });
    assert.match(cleanHtml, /PASS/);
    assert.match(cleanHtml, /0 findings/);

    // 550 nodes with failing node at the very end
    const manyNodes = [];
    for (let i = 0; i < 550; i++) {
      manyNodes.push({
        id: `#item-${i}`,
        parentId: '#grid',
        tag: 'div',
        rect: { x: (i % 10) * 100, y: Math.floor(i / 10) * 50, w: 80, h: 30 },
        isLeaf: true,
      });
    }
    manyNodes.push({
      id: '#overflow-tail-node',
      parentId: '#grid',
      tag: 'div',
      rect: { x: 10, y: 3000, w: 1600, h: 40 },
      isLeaf: true,
    });
    const largeSnap = { viewportId: 'desktop-1280', viewportWidthPx: 1280, viewportHeightPx: 900, nodes: manyNodes };
    const largeReport = audit([largeSnap]);
    const largeHtml = formatHtmlReport(largeReport, { snapshots: [largeSnap], maxWireframeNodes: 100 });
    assert.match(largeHtml, /rendering 101 incl\. all failing/);
    assert.ok(largeHtml.includes('#overflow-tail-node'));
  });

  it('CLI audit, diff & replay --html write valid files without altering stdout or exit codes', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'spatial-html-cli-'));
    try {
      const auditHtml = path.join(tmpDir, 'nested/audit.html');
      const diffHtml = path.join(tmpDir, 'diff.html');
      const replayHtml = path.join(tmpDir, 'replay.html');
      const beforePath = path.join(tmpDir, 'before.json');
      const afterPath = path.join(tmpDir, 'after.json');
      const recDir = path.join(tmpDir, 'rec');

      const brokenSnap = [
        {
          viewportId: 'mobile-390',
          viewportWidthPx: 390,
          viewportHeightPx: 900,
          url: 'http://localhost/test',
          nodes: [{ id: '#wide', parentId: null, tag: 'div', rect: { x: 0, y: 0, w: 480, h: 40 }, isLeaf: true }],
        },
      ];
      const cleanSnap = [
        {
          viewportId: 'mobile-390',
          viewportWidthPx: 390,
          viewportHeightPx: 900,
          url: 'http://localhost/test',
          nodes: [{ id: '#wide', parentId: null, tag: 'div', rect: { x: 0, y: 0, w: 200, h: 40 }, isLeaf: true }],
        },
      ];

      // 1. audit --compact --html
      const auditOut = makeBufferStream();
      const auditCode = await runCli(
        ['audit', 'http://localhost/test', '--viewports', '390', '--compact', '--html', auditHtml],
        {
          stdout: auditOut,
          stderr: makeBufferStream(),
          launchBrowser: makeFakeBrowser(() => brokenSnap[0].nodes),
        },
      );
      assert.equal(auditCode, 1);
      assert.equal(JSON.parse(auditOut.text()).findings[0].k, 'HORIZONTAL_OVERFLOW');
      assert.ok(fs.existsSync(auditHtml));
      const auditContent = fs.readFileSync(auditHtml, 'utf8');
      assert.match(auditContent, /HORIZONTAL_OVERFLOW/);
      assert.match(auditContent, /class="wireframe-svg"/);

      // 2. diff --json --html
      fs.writeFileSync(beforePath, JSON.stringify(cleanSnap));
      fs.writeFileSync(afterPath, JSON.stringify(brokenSnap));
      const diffOut = makeBufferStream();
      const diffCode = await runCli(['diff', beforePath, afterPath, '--json', '--html', diffHtml], {
        stdout: diffOut,
        stderr: makeBufferStream(),
      });
      assert.equal(diffCode, 1);
      assert.equal(JSON.parse(diffOut.text()).findings[0].kind, 'BREAKPOINT_OVERFLOW');
      assert.match(fs.readFileSync(diffHtml, 'utf8'), /BREAKPOINT_OVERFLOW/);

      // 3. replay --compact --html
      saveRecording(recDir, { name: 'html-replay', steps: [{ name: 'step-1', snapshots: brokenSnap }] });
      const repOut = makeBufferStream();
      const repCode = await runCli(['replay', recDir, '--compact', '--html', replayHtml], {
        stdout: repOut,
        stderr: makeBufferStream(),
      });
      assert.equal(repCode, 1);
      assert.equal(JSON.parse(repOut.text()).ok, false);
      const repContent = fs.readFileSync(replayHtml, 'utf8');
      assert.match(repContent, /html-replay/);
      assert.match(repContent, /step-1/);

      // 4. --html missing argument returns exit code 2
      const errBuf = makeBufferStream();
      assert.equal(
        await runCli(['replay', recDir, '--html'], { stdout: makeBufferStream(), stderr: errBuf }),
        2,
      );
      assert.match(errBuf.text(), /--html requires a file path/);
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});

describe('@spatial-check/core JUnit XML Reporter (--junit)', () => {
  it('emits well-formed JUnit XML with pass/fail testcases, accurate counts & timing', () => {
    const cleanSnap = {
      viewportId: 'desktop-1280',
      viewportWidthPx: 1280,
      viewportHeightPx: 900,
      nodes: [{ id: '#ok', parentId: null, tag: 'div', rect: { x: 10, y: 10, w: 200, h: 40 }, isLeaf: true }],
    };
    const brokenSnap = {
      viewportId: 'mobile-390',
      viewportWidthPx: 390,
      viewportHeightPx: 844,
      nodes: [
        { id: '#wide-1', parentId: null, tag: 'div', rect: { x: 0, y: 0, w: 500, h: 40 }, isLeaf: true },
        { id: '#wide-2', parentId: null, tag: 'div', rect: { x: 0, y: 60, w: 460, h: 40 }, isLeaf: true },
      ],
    };

    const report = audit([cleanSnap, brokenSnap]);
    report.durationMs = 42;
    const xml = formatJunitXml(report, { suiteName: 'checkout-audit' });

    assert.ok(xml.startsWith('<?xml version="1.0" encoding="UTF-8"?>\n'));
    // 2 viewports checked -> 2 testcases, 1 failed testcase (even with 2 findings on mobile-390)
    assert.match(xml, /<testsuites name="checkout-audit" tests="2" failures="1" errors="0" skipped="0" time="0\.042">/);
    assert.match(xml, /<testsuite name="checkout-audit" tests="2" failures="1" errors="0" skipped="0" time="0\.042">/);
    assert.match(xml, /<testcase classname="checkout-audit" name="desktop-1280" time="0\.021" \/>/);
    assert.match(xml, /<testcase classname="checkout-audit" name="mobile-390" time="0\.021">/);
    assert.match(xml, /<failure type="HORIZONTAL_OVERFLOW" message="#wide-1:/);
    assert.match(xml, /<failure type="HORIZONTAL_OVERFLOW" message="#wide-2:/);
    assert.match(xml, /Metrics: \{/);
  });

  it('escapes XML entities (<, >, &, ", \') and strips illegal XML 1.0 control characters', () => {
    const report = {
      ok: false,
      mode: 'audit',
      durationMs: 12,
      viewportsChecked: ['vp<&>"\''],
      findings: [
        {
          kind: 'FORBIDDEN_TEXT',
          severity: 'error',
          viewportId: 'vp<&>"\'',
          nodeId: 'btn[title="A & B \'C\'"]\x00\x07\x1F',
          message: 'Found <bad> & "quoted" \'text\'\x00\x0B\uFFFE',
          metrics: { sample: '<x>&"\'' },
        },
      ],
    };
    const xml = formatJunitXml(report, { suiteName: 'suite<&>"\'\x00' });
    assert.equal(/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F\uFFFE\uFFFF]/.test(xml), false);
    assert.ok(xml.includes('&lt;bad&gt; &amp; &quot;quoted&quot; &apos;text&apos;'));
    assert.ok(xml.includes('name="vp&lt;&amp;&gt;&quot;&apos;"'));
    assert.ok(xml.includes('name="suite&lt;&amp;&gt;&quot;&apos;"'));
  });

  it('emits one <testsuite> per step for ReplayResult and works via CLI audit|diff|replay --junit', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'spatial-junit-cli-'));
    try {
      const auditXml = path.join(tmpDir, 'audit.xml');
      const diffXml = path.join(tmpDir, 'diff.xml');
      const replayXml = path.join(tmpDir, 'replay.xml');
      const beforePath = path.join(tmpDir, 'before.json');
      const afterPath = path.join(tmpDir, 'after.json');
      const recDir = path.join(tmpDir, 'rec');

      const cleanSnap = [
        { viewportId: 'mobile-390', viewportWidthPx: 390, viewportHeightPx: 900, nodes: [{ id: '#a', parentId: null, tag: 'div', rect: { x: 0, y: 0, w: 100, h: 40 }, isLeaf: true }] },
      ];
      const brokenSnap = [
        { viewportId: 'mobile-390', viewportWidthPx: 390, viewportHeightPx: 900, nodes: [{ id: '#a', parentId: null, tag: 'div', rect: { x: 0, y: 0, w: 500, h: 40 }, isLeaf: true }] },
      ];

      // 1. audit --compact --junit
      const auditOut = makeBufferStream();
      assert.equal(
        await runCli(['audit', 'http://localhost/x', '--viewports', '390', '--compact', '--junit', auditXml], {
          stdout: auditOut,
          stderr: makeBufferStream(),
          launchBrowser: makeFakeBrowser(() => brokenSnap[0].nodes),
        }),
        1,
      );
      assert.equal(JSON.parse(auditOut.text()).ok, false);
      assert.match(fs.readFileSync(auditXml, 'utf8'), /type="HORIZONTAL_OVERFLOW"/);

      // 2. diff --json --junit
      fs.writeFileSync(beforePath, JSON.stringify(cleanSnap));
      fs.writeFileSync(afterPath, JSON.stringify(brokenSnap));
      const diffOut = makeBufferStream();
      assert.equal(
        await runCli(['diff', beforePath, afterPath, '--json', '--junit', diffXml], {
          stdout: diffOut,
          stderr: makeBufferStream(),
        }),
        1,
      );
      assert.equal(JSON.parse(diffOut.text()).findings[0].kind, 'BREAKPOINT_OVERFLOW');
      assert.match(fs.readFileSync(diffXml, 'utf8'), /type="BREAKPOINT_OVERFLOW"/);

      // 3. replay --junit (2 steps -> 2 <testsuite> elements)
      saveRecording(recDir, {
        name: 'multi-step',
        steps: [
          { name: 'open', snapshots: cleanSnap },
          { name: 'broken', snapshots: brokenSnap, diffFromPrev: true },
        ],
      });
      const repOut = makeBufferStream();
      assert.equal(
        await runCli(['replay', recDir, '--compact', '--junit', replayXml], {
          stdout: repOut,
          stderr: makeBufferStream(),
        }),
        1,
      );
      const xml = fs.readFileSync(replayXml, 'utf8');
      assert.match(xml, /<testsuite name="multi-step:open" tests="1" failures="0"/);
      assert.match(xml, /<testsuite name="multi-step:broken" tests="1" failures="1"/);
      assert.match(xml, /type="DIFF:BREAKPOINT_OVERFLOW"/);

      // Missing arg -> exit 2
      assert.equal(
        await runCli(['replay', recDir, '--junit'], { stdout: makeBufferStream(), stderr: makeBufferStream() }),
        2,
      );
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});

function assertValidSarif210(sarif, expectedDriverName) {
  assert.equal(sarif.$schema, 'https://json.schemastore.org/sarif-2.1.0.json');
  assert.equal(sarif.version, '2.1.0');
  assert.ok(Array.isArray(sarif.runs) && sarif.runs.length === 1);
  const run = sarif.runs[0];
  assert.equal(run.tool.driver.name, expectedDriverName);
  assert.match(run.tool.driver.version, /^\d+\.\d+\.\d+/);
  assert.ok(run.tool.driver.informationUri.startsWith('https://'));
  assert.ok(Array.isArray(run.tool.driver.rules) && run.tool.driver.rules.length >= 15);

  const ruleMap = new Map(run.tool.driver.rules.map((r, i) => [r.id, { rule: r, index: i }]));
  assert.equal(ruleMap.size, run.tool.driver.rules.length, 'SARIF rule IDs must be unique');
  for (const r of run.tool.driver.rules) {
    assert.ok(r.shortDescription?.text, `Rule ${r.id} missing shortDescription.text`);
    assert.ok(['error', 'warning', 'note'].includes(r.defaultConfiguration?.level));
  }

  for (const res of run.results) {
    const entry = ruleMap.get(res.ruleId);
    assert.ok(entry, `Result ruleId "${res.ruleId}" must be declared in tool.driver.rules`);
    assert.equal(res.ruleIndex, entry.index);
    assert.ok(['error', 'warning', 'note'].includes(res.level));
    assert.ok(typeof res.message?.text === 'string' && res.message.text.length > 0);
    assert.match(res.partialFingerprints?.primaryLocationLineHash || '', /^[0-9a-f]{64}$/);
    assert.ok(Array.isArray(res.locations) && res.locations.length >= 1);
    const loc = res.locations[0];
    assert.ok(typeof loc.physicalLocation?.artifactLocation?.uri === 'string' && loc.physicalLocation.artifactLocation.uri.length > 0);
    assert.ok(Number.isInteger(loc.physicalLocation?.region?.startLine) && loc.physicalLocation.region.startLine >= 1);
    assert.ok(Array.isArray(loc.logicalLocations) && loc.logicalLocations.length >= 1);
  }
}

describe('@spatial-check/core SARIF 2.1.0 Reporter (--sarif)', () => {
  it('conforms to SARIF 2.1.0, declares every audit and diff rule, and produces deterministic SHA-256 fingerprints', () => {
    const snap = {
      viewportId: 'mobile-390',
      viewportWidthPx: 390,
      viewportHeightPx: 844,
      nodes: [
        { id: '#a', parentId: '#row', tag: 'div', rect: { x: 10, y: 10, w: 100, h: 40 }, isLeaf: true },
        { id: '#b', parentId: '#row', tag: 'div', rect: { x: 80, y: 15, w: 400, h: 40 }, isLeaf: true },
      ],
    };
    const report1 = audit([snap]);
    report1.durationMs = 11;
    const report2 = audit([snap]);
    report2.durationMs = 999;

    const sarif1 = JSON.parse(formatSarif(report1, { artifactUri: 'http://localhost:3000/checkout' }));
    const sarif2 = JSON.parse(formatSarif(report2, { artifactUri: 'http://localhost:3000/checkout' }));
    assertValidSarif210(sarif1, 'spatial-check');

    const ruleIds = new Set(sarif1.runs[0].tool.driver.rules.map((r) => r.id));
    for (const expected of [
      'HORIZONTAL_OVERFLOW',
      'UNINTENDED_OVERLAP',
      'CONTAINER_CLIP',
      'POPOVER_CLIP',
      'GRID_ROW_CRUSH',
      'PEER_ASYMMETRY',
      'TARGET_TOO_SMALL',
      'TEXT_OCCLUDED',
      'BROKEN_WORD',
      'SECTION_COLLAPSE',
      'DIFF:SECTION_COLLAPSE',
      'FORBIDDEN_TEXT',
      'DIFF:OVERLAP',
      'DIFF:GAP_COLLAPSE',
      'DIFF:ALIGNMENT_DRIFT',
      'DIFF:CONTAINER_CLIP',
      'DIFF:GRID_ROW_CRUSH',
      'DIFF:PEER_ASYMMETRY',
      'DIFF:BREAKPOINT_OVERFLOW',
    ]) {
      assert.ok(ruleIds.has(expected), `Missing SARIF rule ${expected}`);
    }

    assert.ok(sarif1.runs[0].results.length >= 2);
    const overlapRes = sarif1.runs[0].results.find((r) => r.ruleId === 'UNINTENDED_OVERLAP');
    assert.ok(overlapRes);
    assert.equal(overlapRes.properties.viewportId, 'mobile-390');
    assert.equal(overlapRes.properties.secondaryNodeId, '#b');
    assert.ok(overlapRes.properties.metrics);

    // Fingerprints are deterministic across runs regardless of durationMs
    assert.deepEqual(
      sarif1.runs[0].results.map((r) => r.partialFingerprints.primaryLocationLineHash),
      sarif2.runs[0].results.map((r) => r.partialFingerprints.primaryLocationLineHash),
    );
  });

  it('CLI supports combined --compact --html --junit --sarif across audit, diff & replay without altering stdout or exit codes', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'spatial-sarif-cli-'));
    try {
      const htmlPath = path.join(tmpDir, 'out.html');
      const junitPath = path.join(tmpDir, 'out.xml');
      const sarifPath = path.join(tmpDir, 'out.sarif');
      const diffSarif = path.join(tmpDir, 'diff.sarif');
      const replaySarif = path.join(tmpDir, 'replay.sarif');
      const beforePath = path.join(tmpDir, 'before.json');
      const afterPath = path.join(tmpDir, 'after.json');
      const recDir = path.join(tmpDir, 'rec');

      const cleanSnap = [
        { viewportId: 'mobile-390', viewportWidthPx: 390, viewportHeightPx: 900, nodes: [{ id: '#cta', parentId: null, tag: 'button', rect: { x: 10, y: 10, w: 120, h: 40 }, isLeaf: true }] },
      ];
      const brokenSnap = [
        { viewportId: 'mobile-390', viewportWidthPx: 390, viewportHeightPx: 900, nodes: [{ id: '#cta', parentId: null, tag: 'button', rect: { x: 10, y: 10, w: 460, h: 40 }, isLeaf: true }] },
      ];

      // Combined flags on audit
      const auditOut = makeBufferStream();
      const code = await runCli(
        [
          'audit',
          'http://localhost/page',
          '--viewports',
          '390',
          '--compact',
          '--html',
          htmlPath,
          '--junit',
          junitPath,
          '--sarif',
          sarifPath,
        ],
        {
          stdout: auditOut,
          stderr: makeBufferStream(),
          launchBrowser: makeFakeBrowser(() => brokenSnap[0].nodes),
        },
      );
      assert.equal(code, 1);
      assert.equal(JSON.parse(auditOut.text()).findings[0].k, 'HORIZONTAL_OVERFLOW');
      assert.ok(fs.existsSync(htmlPath));
      assert.ok(fs.existsSync(junitPath));
      const auditSarif = JSON.parse(fs.readFileSync(sarifPath, 'utf8'));
      assertValidSarif210(auditSarif, 'spatial-check');
      assert.equal(auditSarif.runs[0].results[0].ruleId, 'HORIZONTAL_OVERFLOW');

      // diff --sarif -> DIFF:BREAKPOINT_OVERFLOW
      fs.writeFileSync(beforePath, JSON.stringify(cleanSnap));
      fs.writeFileSync(afterPath, JSON.stringify(brokenSnap));
      const diffOut = makeBufferStream();
      assert.equal(
        await runCli(['diff', beforePath, afterPath, '--compact', '--sarif', diffSarif], {
          stdout: diffOut,
          stderr: makeBufferStream(),
        }),
        1,
      );
      const parsedDiffSarif = JSON.parse(fs.readFileSync(diffSarif, 'utf8'));
      assertValidSarif210(parsedDiffSarif, 'spatial-check');
      assert.equal(parsedDiffSarif.runs[0].results[0].ruleId, 'DIFF:BREAKPOINT_OVERFLOW');

      // replay --sarif
      saveRecording(recDir, {
        name: 'sarif-rec',
        steps: [
          { name: 'clean', snapshots: cleanSnap },
          { name: 'broken', snapshots: brokenSnap, diffFromPrev: true },
        ],
      });
      assert.equal(
        await runCli(['replay', recDir, '--compact', '--sarif', replaySarif], {
          stdout: makeBufferStream(),
          stderr: makeBufferStream(),
        }),
        1,
      );
      const parsedRepSarif = JSON.parse(fs.readFileSync(replaySarif, 'utf8'));
      assertValidSarif210(parsedRepSarif, 'spatial-check');
      assert.ok(parsedRepSarif.runs[0].results.some((r) => r.ruleId === 'HORIZONTAL_OVERFLOW'));
      assert.ok(parsedRepSarif.runs[0].results.some((r) => r.ruleId === 'DIFF:BREAKPOINT_OVERFLOW'));

      // Missing arg -> exit 2
      assert.equal(
        await runCli(['replay', recDir, '--sarif'], { stdout: makeBufferStream(), stderr: makeBufferStream() }),
        2,
      );
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});

describe('@spatial-check/core Reporters — Stress, Edge Cases & Symlinked Bin', () => {
  it('generates HTML, JUnit XML & SARIF rapidly for 300-node multi-viewport reports with unique SVG pattern IDs', () => {
    const makeLargeSnap = (viewportId, width) => {
      const nodes = [];
      for (let i = 0; i < 300; i++) {
        nodes.push({
          id: `#node-${i}`,
          parentId: '#container',
          tag: 'div',
          rect: { x: (i % 5) * 60, y: Math.floor(i / 5) * 35, w: 50, h: 28 },
          isLeaf: true,
        });
      }
      nodes.push({
        id: '#overflow-item',
        parentId: '#container',
        tag: 'div',
        rect: { x: 10, y: 2200, w: width + 80, h: 36 },
        isLeaf: true,
      });
      return { viewportId, viewportWidthPx: width, viewportHeightPx: 900, nodes };
    };

    const snaps = [makeLargeSnap('desktop-1280', 1280), makeLargeSnap('mobile-390', 390)];
    const report = audit(snaps);
    assert.equal(report.ok, false);

    const t0 = performance.now();
    const html = formatHtmlReport(report, { snapshots: snaps, maxWireframeNodes: 150 });
    const xml = formatJunitXml(report, { suiteName: 'stress' });
    const sarifStr = formatSarif(report, { artifactUri: 'stress.json' });
    const elapsedMs = performance.now() - t0;

    assert.ok(elapsedMs < 500, `Expected 300-node multi-viewport reporting < 500ms, got ${elapsedMs.toFixed(1)}ms`);

    // Every SVG <pattern id="..."> must be unique across viewport tabs!
    const patternIds = [...html.matchAll(/<pattern id="([^"]+)"/g)].map((m) => m[1]);
    assert.equal(patternIds.length, 2);
    assert.equal(new Set(patternIds).size, 2, `Duplicate SVG pattern IDs found: ${patternIds.join(', ')}`);

    assert.ok(xml.includes('tests="2" failures="2"'));
    const sarif = JSON.parse(sarifStr);
    assertValidSarif210(sarif, 'spatial-check');
    assert.equal(sarif.runs[0].results.length, report.findings.length);
  });

  it('handles --flag=value syntax and symlinked bin execution generating HTML, JUnit & SARIF together', () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'spatial-symlink-reporters-'));
    try {
      const recDir = path.join(tmpDir, 'rec');
      const linkBin = path.join(tmpDir, 'spatial-check');
      fs.symlinkSync(cliEntry, linkBin);

      saveRecording(recDir, {
        name: 'symlink-check',
        steps: [
          {
            name: 'clean-step',
            snapshots: [{ viewportId: 'vp-390', viewportWidthPx: 390, viewportHeightPx: 900, nodes: [] }],
          },
        ],
      });

      const htmlOut = path.join(tmpDir, 'out.html');
      const xmlOut = path.join(tmpDir, 'out.xml');
      const sarifOut = path.join(tmpDir, 'out.sarif');

      const stdout = execFileSync(
        process.execPath,
        [linkBin, 'replay', recDir, '--compact', `--html=${htmlOut}`, `--junit=${xmlOut}`, `--sarif=${sarifOut}`],
        { encoding: 'utf8' },
      );
      assert.equal(JSON.parse(stdout).ok, true);
      assert.match(fs.readFileSync(htmlOut, 'utf8'), /^<!doctype html>/i);
      assert.match(fs.readFileSync(xmlOut, 'utf8'), /^<\?xml version="1\.0" encoding="UTF-8"\?>/);
      assertValidSarif210(JSON.parse(fs.readFileSync(sarifOut, 'utf8')), 'spatial-check');
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});
