import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';

import { audit, diff, formatHtmlReport, saveRecording } from '../src/index.mjs';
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
