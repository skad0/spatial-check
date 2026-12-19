import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';

import { audit, diff, formatHtmlReport, formatJunitXml, replayRecording, saveRecording } from '../src/index.mjs';
import { runCli } from '../src/cli.mjs';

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
