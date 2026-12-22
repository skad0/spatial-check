import assert from 'node:assert/strict';
import { execFile, spawn } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import readline from 'node:readline';
import { after, before, describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

import {
  auditPage,
  capture,
  diff,
  launchChromium,
  runJourney,
  spatialMatchers,
} from '../src/playwright.mjs';
import { audit } from '../src/audit.mjs';
import { saveRecording } from '../src/recordings.mjs';

const execFileAsync = promisify(execFile);
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const pkgRoot = path.resolve(__dirname, '..');
const scenesDir = path.resolve(pkgRoot, '../../examples/scenes');
const cliPath = path.join(pkgRoot, 'src/cli.mjs');
const mcpPath = path.join(pkgRoot, 'src/mcp.mjs');

let server;
let baseUrl;
let browser;
let page;

before(async () => {
  server = http.createServer((req, res) => {
    const reqPath = (req.url || '/').split('?')[0];
    const safeName = path.basename(reqPath);
    const full = path.join(scenesDir, safeName);
    if (!fs.existsSync(full) || !fs.statSync(full).isFile()) {
      res.writeHead(404);
      res.end('Not Found');
      return;
    }
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    fs.createReadStream(full).pipe(res);
  });

  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address();
  baseUrl = `http://127.0.0.1:${addr.port}`;

  browser = await launchChromium();
  page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
});

after(async () => {
  if (browser) await browser.close();
  if (server) await new Promise((resolve) => server.close(resolve));
});

describe('Real Chromium E2E — HTML Scenes, CDP Capture, Journey & Matchers', () => {
  it('clean.html produces 0 findings across 1280 / 768 / 390 and measures CDP latency', async () => {
    await page.goto(`${baseUrl}/clean.html`, { waitUntil: 'load' });
    // Warm up once, then measure 3-viewport CDP capture
    await capture(page, { viewports: [1280, 768, 390] });

    const t0 = performance.now();
    const snapshots = await capture(page, { viewports: [1280, 768, 390] });
    const elapsedMs = performance.now() - t0;
    const perVpMs = Math.round((elapsedMs / snapshots.length) * 100) / 100;
    console.log(
      `[benchmark] CDP capture 3 viewports (1280, 768, 390): ${Math.round(elapsedMs * 100) / 100}ms total (${perVpMs}ms/viewport, ${snapshots[0].nodes.length} nodes)`,
    );

    assert.equal(snapshots.length, 3);
    assert.deepEqual(
      snapshots.map((s) => s.viewportWidthPx),
      [1280, 768, 390],
    );

    const report = await auditPage(page, { viewports: [1280, 768, 390] });
    const tProbe0 = performance.now();
    await page.evaluate(
      (fnSrc) => (0, eval)(`(${fnSrc})`)({ viewportId: 'bench-1280' }),
      (await import('../src/probe.mjs')).captureDomSnapshot.toString(),
    );
    const probeMs = Math.round((performance.now() - tProbe0) * 100) / 100;
    const { audit } = await import('../src/index.mjs');
    const engineReport = audit(snapshots);
    console.log(
      `[benchmark] Single-viewport DOM probe: ${probeMs}ms | Pure JS audit (3 viewports): ${engineReport.durationMs}ms`,
    );
    assert.equal(report.ok, true, `Expected clean.html to pass, got: ${JSON.stringify(report.findings)}`);
    assert.equal(report.findings.length, 0);

    const matcherRes = await spatialMatchers.toPassSpatialAudit(page, { viewports: [1280, 768, 390] });
    assert.equal(matcherRes.pass, true);
  });

  it('mobile-overflow.html catches HORIZONTAL_OVERFLOW on 390px and passes 1280px', async () => {
    await page.goto(`${baseUrl}/mobile-overflow.html`, { waitUntil: 'load' });
    const report = await auditPage(page, { viewports: [1280, 390] });
    assert.equal(report.ok, false);
    assert.equal(report.findings.filter((f) => f.viewportId === 'desktop-1280').length, 0);
    const mobileHits = report.findings.filter((f) => f.viewportId === 'mobile-390');
    assert.ok(mobileHits.some((f) => f.kind === 'HORIZONTAL_OVERFLOW' && f.nodeId === '[data-testid="wide-cta"]'));
  });

  it('popover-clip.html catches POPOVER_CLIP (VIS-01 class)', async () => {
    await page.goto(`${baseUrl}/popover-clip.html`, { waitUntil: 'load' });
    const report = await auditPage(page, { viewports: [1280, 390] });
    assert.equal(report.ok, false);
    assert.ok(
      report.findings.some(
        (f) =>
          f.kind === 'POPOVER_CLIP' &&
          f.nodeId === '[data-testid="actions-menu"]' &&
          f.secondaryNodeId === '[data-testid="clipped-header"]',
      ),
      `Expected POPOVER_CLIP on actions-menu, got: ${JSON.stringify(report.findings)}`,
    );
  });

  it('toolbar-clip.html catches CONTAINER_CLIP', async () => {
    await page.goto(`${baseUrl}/toolbar-clip.html`, { waitUntil: 'load' });
    const report = await auditPage(page, { viewports: [1280] });
    assert.equal(report.ok, false);
    assert.ok(
      report.findings.some(
        (f) => f.kind === 'CONTAINER_CLIP' && f.nodeId === '[data-testid="editor-toolbar"]',
      ),
      `Expected CONTAINER_CLIP on editor-toolbar, got: ${JSON.stringify(report.findings)}`,
    );
  });

  it('sibling-overlap.html catches UNINTENDED_OVERLAP', async () => {
    await page.goto(`${baseUrl}/sibling-overlap.html`, { waitUntil: 'load' });
    const report = await auditPage(page, { viewports: [1280, 390] });
    assert.equal(report.ok, false);
    assert.ok(
      report.findings.some((f) => f.kind === 'UNINTENDED_OVERLAP'),
      `Expected UNINTENDED_OVERLAP, got: ${JSON.stringify(report.findings)}`,
    );
  });

  it('grid-crush.html catches GRID_ROW_CRUSH', async () => {
    await page.goto(`${baseUrl}/grid-crush.html`, { waitUntil: 'load' });
    const report = await auditPage(page, { viewports: [1280] });
    assert.equal(report.ok, false);
    assert.ok(
      report.findings.some(
        (f) => f.kind === 'GRID_ROW_CRUSH' && f.nodeId === '[data-testid="crushed-heading"]',
      ),
      `Expected GRID_ROW_CRUSH on crushed-heading, got: ${JSON.stringify(report.findings)}`,
    );
  });

  it('coincidental-align.html produces 0 findings on audit & 0 ALIGNMENT_DRIFT on diff after shifting header', async () => {
    await page.goto(`${baseUrl}/coincidental-align.html`, { waitUntil: 'load' });
    const beforeAudit = await auditPage(page, { viewports: [1280] });
    assert.equal(beforeAudit.ok, true, `Expected clean audit, got: ${JSON.stringify(beforeAudit.findings)}`);

    const beforeSnaps = await capture(page, { viewports: [1280] });
    await page.click('#shift-header');
    const afterSnaps = await capture(page, { viewports: [1280] });

    const diffReport = diff(beforeSnaps, afterSnaps);
    assert.equal(diffReport.ok, true, `Expected 0 diff findings, got: ${JSON.stringify(diffReport.findings)}`);
    assert.equal(diffReport.findings.length, 0);

    const matcherRes = spatialMatchers.toHaveNoSpatialRegressions(diffReport);
    assert.equal(matcherRes.pass, true);
  });

  it('does not flag deliberate CSS patterns, and still flags the defect each one resembles', async () => {
    const long = 'A long title that does not fit in the space it is given here';
    const srOnly = 'position: absolute; width: 1px; height: 1px; overflow: hidden; clip: rect(0, 0, 0, 0); white-space: nowrap';
    const cases = [
      ['sr-only', `<h2 style="${srOnly}">${long}</h2><label><input type="checkbox" style="${srOnly}">Dark</label>`, []],
      ['ellipsis', `<p id="p" style="width: 120px; overflow: hidden; white-space: nowrap; text-overflow: ellipsis">${long}</p>`, []],
      ['ellipsis cut vertically', `<p id="p" style="width: 120px; height: 8px; overflow: hidden; white-space: nowrap; text-overflow: ellipsis">${long}</p>`, ['CONTAINER_CLIP #p']],
      ['line clamp', `<p style="width: 120px; overflow: hidden; display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical">${long}</p>`, []],
      ['plain cut-off text', `<p id="p" style="width: 120px; overflow: hidden; white-space: nowrap">${long}</p>`, ['CONTAINER_CLIP #p']],
      ['wrapped links', `<div style="width: 200px">${`<a href="#">${long}</a> `.repeat(3)}</div>`, []],
      ['float', '<div><figure style="float: right; width: 90px; height: 90px"></figure><p>Text wraps around it</p></div>', []],
      ['skip link', '<a href="#" style="position: absolute; left: -9999px">Skip</a>', []],
      ['closed drawer', '<aside style="position: fixed; top: 0; right: 0; width: 300px; height: 100%; transform: translateX(100%)"><p>x</p></aside>', []],
      ['half-open drawer', '<aside id="d" style="position: fixed; top: 0; right: 0; width: 300px; height: 100%; transform: translateX(50%)"></aside>', ['HORIZONTAL_OVERFLOW #d']],
      ['off-screen open menu', '<div id="m" role="menu" style="position: fixed; left: 2000px; width: 100px; height: 40px">x</div>', ['POPOVER_CLIP #m']],
      ['native dialog past the viewport', '<dialog id="n" open style="position: fixed; margin: 0; left: 0; top: 700px; height: 300px"></dialog>', ['POPOVER_CLIP #n']],
      ['auto rows in @layer/@media', '<style>@layer a { @media (min-width: 1px) { .g { display: grid; grid-template-rows: auto auto } } }</style><div class="g"><div style="height: 9px; line-height: 40px">x</div><b style="margin-left: 60px">y</b></div>', []],
      ['fixed rows in @layer/@media', '<style>@layer a { @media (min-width: 1px) { .g { display: grid; grid-template-rows: repeat(2, 1rem) } } }</style><div class="g"><div id="c" style="height: 60px">x</div></div>', ['GRID_ROW_CRUSH #c']],
      ['named grid area', '<div style="display: grid; grid-template: \'a\' 20px \'b\' auto \'c\' auto"><div style="grid-row: a / c; height: 300px"></div></div>', []],
      ['thumbnail beside text', '<div style="display: flex; align-items: start"><a class="t" style="width: 144px; height: 81px"><i>i</i></a><a class="t" style="width: 350px; height: 38px"><i>i</i></a></div>', []],
      ['uneven cards', '<div style="display: flex; align-items: start"><a class="t" style="width: 144px; height: 81px"><i>i</i></a><a class="t" id="s" style="width: 144px; height: 38px"><i>i</i></a></div>', ['PEER_ASYMMETRY']],
    ];
    for (const [name, html, expected] of cases) {
      await page.setContent(`<style>* { margin: 0 }</style><main>${html}</main>`);
      const { findings } = audit(await capture(page, { viewports: [1280] }), { minTargetPx: 12 });
      const actual = findings.map((f) => (f.kind === 'PEER_ASYMMETRY' ? f.kind : `${f.kind} ${f.nodeId}`));
      assert.deepEqual(actual, expected, name);
    }

    await page.setContent('<style>* { margin: 0 }</style><div id="app"><header style="position: sticky; top: 0; height: 60px"></header><section style="height: 3000px"></section></div>');
    await page.evaluate(() => scrollTo(0, 600));
    assert.deepEqual(audit(await capture(page, { viewports: [1280] })).findings, [], 'sticky header over scrolled content');
  });

  it('reports content that spills onto other content, whatever their parents, and only then', async () => {
    const long = 'NorthwindTradersInternational';
    const cell = 'width: 90px; font: 16px/20px sans-serif';
    const row = (first, second) => `<table style="table-layout: fixed; width: 180px; border-spacing: 0"><tr>${first}${second}</tr></table>`;
    const spill = 'UNINTENDED_OVERLAP';
    const cases = [
      ['text into the next cell', row(`<td id="a" style="${cell}">${long}</td>`, `<td id="b" style="${cell}">Overdue</td>`), [spill]],
      ['nested control into the next cell', row(`<td style="${cell}"><button style="width: 150px">Open</button></td>`, `<td style="${cell}"><b>Overdue</b></td>`), [spill]],
      ['between unrelated parents', `<div style="${cell}; float: none"><p>${long}</p></div><div style="${cell}; margin: -20px 0 0 100px"><p>Paid</p></div>`, [spill]],
      ['fixed height, next block', `<div style="${cell}; height: 20px">${'word '.repeat(12)}</div><p>Next paragraph</p>`, [spill]],
      ['clipped spill', row(`<td style="${cell}; overflow: hidden; text-overflow: ellipsis; white-space: nowrap">${long}</td>`, `<td style="${cell}">Overdue</td>`), []],
      ['clipped by an ancestor', `<div style="display: flex; width: 300px"><div style="width: 90px; overflow: auto"><span>${long}</span></div><b>Paid</b></div>`, []],
      ['spill into empty space', row(`<td style="${cell}">${long}</td>`, `<td style="${cell}"></td>`), []],
      ['menu over the page', `<p>Text below the menu</p><div role="menu" style="position: absolute; top: 0; left: 0"><button>Edit</button></div>`, []],
      ['badge on a button', '<div style="position: relative"><button style="width: 90px">Inbox</button><b style="position: absolute; left: 60px; top: 0">9</b></div>', []],
      ['screen-reader text inside a link', `<div style="display: flex; gap: 8px"><a href="#" style="width: 40px">Fork<span style="position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%)">${long}</span></a><a href="#">Star<span style="display: inline-block; width: 1px; height: 1px; overflow: hidden">${long}</span></a><b>Watch</b></div>`, []],
      ['clip-path: inset', `<div style="display: flex"><div style="width: 60px; clip-path: inset(0 5px 0 0)"><button style="width: 140px">Icons</button></div><b>Card</b></div>`, []],
      ['clip-path that leaves room', `<div style="display: flex"><div style="width: 60px; clip-path: inset(0 -90px 0 0)"><button style="width: 140px">Icons</button></div><b>Card</b></div>`, [spill]],
      ['hidden label in a web component', `<div style="display: flex; gap: 30px"><x-btn><template shadowrootmode="open"><span style="display: block; position: absolute; width: 1px; height: 1px; overflow: hidden"><slot></slot></span><i style="display: block; width: 30px; height: 20px"></i></template>${long}</x-btn><b>Next</b></div>`, []],
      ['tight headings', '<h1 style="font: 700 48px/1 serif">Typography</h1><h2 style="font: 700 40px/0.9 serif">Tightly set</h2>', []],
      ['ordinary paragraph with links', '<p style="width: 160px">See <a href="#">the guide to layouts</a> and <a href="#">the reference</a> first.</p>', []],
    ];
    for (const [name, html, expected] of cases) {
      await page.setContent(`<style>* { margin: 0 } td { padding: 0 }</style><main>${html}</main>`);
      const { findings } = audit(await capture(page, { viewports: [1280] }), { rules: [spill] });
      assert.deepEqual(findings.map((f) => f.kind), expected, `${name}: ${findings.map((f) => f.message).join('; ')}`);
      for (const f of findings) assert.equal(f.metrics.reason, 'content-spill', name);
    }

    await page.setContent(`<style>* { margin: 0 } td { padding: 0 }</style>${row(`<td id="a" style="${cell}">Short</td>`, `<td style="${cell}">Overdue</td>`)}`);
    const before = await capture(page, { viewports: [1280] });
    await page.evaluate((text) => { document.querySelector('#a').textContent = text; }, long);
    const after = await capture(page, { viewports: [1280] });
    assert.deepEqual(diff(before, after).findings.map((f) => f.kind), ['OVERLAP']);
    assert.deepEqual(diff(after, after).findings, []);
  });

  it('restores a size set with setViewportSize and does not resize when capturing the current viewport', async () => {
    const own = await browser.newPage({ viewport: { width: 1280, height: 900 } });
    try {
      await own.setContent('<script>resizes = 0; addEventListener("resize", () => resizes++)</script>');
      await own.setViewportSize({ width: 390, height: 900 });
      const size = () => own.evaluate(() => new Promise((r) => requestAnimationFrame(() => r([innerWidth, innerHeight, resizes]))));
      const [, , before] = await size();
      await capture(own, { viewports: [390], height: 900 });
      assert.deepEqual(await size(), [390, 900, before]);
      const [wide] = await capture(own, { viewports: [1280], height: 900 });
      assert.equal(wide.viewportWidthPx, 1280);
      assert.deepEqual((await size()).slice(0, 2), [390, 900]);
    } finally {
      await own.close();
    }
  });

  it('reports text hidden behind another element, and accepts text placed on top', async () => {
    const photo = (attrs = '') => `<div id="photo" ${attrs}></div>`;
    const title = '<h1 id="title">Summer sale</h1>';
    const hero = (inner) => `<style>.hero { display: grid } .hero > * { grid-area: 1/1 } #photo { height: 300px; background: #246 } #title { margin: 80px; justify-self: start }</style><section class="hero">${inner}</section>`;
    const intro = '<p id="intro" style="position: relative; height: 40px; width: 300px">We design calm, durable furniture for small apartments and ship it flat in three days, with free returns.</p>';
    const next = (style) => `${intro}<footer id="next" style="position: relative; height: 200px; ${style}"></footer>`;
    const card = (id, style) => `<div id="${id}" style="padding: 30px; height: 60px; background: #eee; ${style}">${id}</div>`;
    const dot = "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='16' height='16'%3E%3Crect width='16' height='16'/%3E%3C/svg%3E";
    const hidden = ['TEXT_OCCLUDED #title #photo'];
    const cases = [
      ['heading behind the photo', hero(title + photo()), hidden],
      ['heading on the photo', hero(photo() + title), []],
      ['heading raised with z-index', hero(title.replace('id=', 'style="z-index: 1" id=') + photo()), []],
      ['next section over the last line', next('background: #eee'), ['TEXT_OCCLUDED #intro #next']],
      ['below the first screen', `<div style="height: 2500px"></div>${next('background: #eee')}`, ['TEXT_OCCLUDED #intro #next']],
      ['below the fold of a body that scrolls by itself', `<style>html { height: 100%; overflow: hidden } body { height: 100%; overflow: auto }</style><div style="height: 2500px"></div>${hero(title + photo())}<div style="height: 900px"></div>`, hidden],
      ['part of a line', next('background: none').replace('</footer>', '<i id="i" style="display: block; width: 40px; height: 60px; background: #eee"></i></footer>'), ['TEXT_OCCLUDED #intro #i']],
      ['photo without pointer events', hero(title + photo('style="pointer-events: none"')), hidden],
      ['transparent box', next(''), []],
      ['transparent box without pointer events', next('pointer-events: none'), []],
      ['scrim', next('background: rgba(0, 0, 0, 0.4)'), []],
      ['gradient that fades out', next('background: linear-gradient(transparent, #000)'), []],
      ['solid gradient', next('background: linear-gradient(#eee, #ccc)'), ['TEXT_OCCLUDED #intro #next']],
      ['menu', `${intro}<div role="menu" style="position: absolute; top: 0; left: 0; width: 300px; height: 90px; background: #fff">Edit</div>`, []],
      ['modal dialog', `${intro}<dialog id="m" style="width: 300px; height: 200px">Hi</dialog><script>document.querySelector('#m').showModal()</script>`, []],
      ['sticky bar', `<header style="position: sticky; top: 0; height: 50px; margin-bottom: -50px; background: #fff"></header>${intro.replace('height: 40px; ', '')}`, []],
      ['text and photo inside one dialog', `<div role="dialog" style="position: fixed; inset: 0">${hero(title + photo())}</div>`, hidden],
      ['text over text', '<div style="display: grid"><p id="a" style="grid-area: 1/1">A first text that is long</p><p id="b" style="grid-area: 1/1; justify-self: start">Second text</p></div>', ['UNINTENDED_OVERLAP #a #b']],
      ['small background icon', next(`background: url(&quot;${dot}&quot;) no-repeat right center`), []],
      ['photo as a background', next(`background: url(&quot;${dot}&quot;) center / cover`), ['TEXT_OCCLUDED #intro #next']],
      ['solid box in a faded one', next('opacity: 0.4').replace('</footer>', '<div style="height: 200px; background: #fff"></div></footer>'), []],
      ['both in one faded box', `<div style="opacity: 0.5">${hero(title + photo())}</div>`, hidden],
      ['cards that partly overlap', card('a', '') + card('b', 'margin-top: -20px'), ['UNINTENDED_OVERLAP #a #b']],
      ['cards that partly overlap, hiding text', card('a', '') + card('b', 'margin-top: -100px; position: relative'), ['TEXT_OCCLUDED #a #b']],
      ['overlapping cards whose text is painted above both backgrounds', card('a', '') + card('b', 'margin-top: -100px'), ['UNINTENDED_OVERLAP #a #b']],
      ['empty box over an empty panel', `<div style="display: grid"><i id="a" style="grid-area: 1/1; height: 90px"></i><i id="b" style="grid-area: 1/1; height: 40px"></i></div>`, ['UNINTENDED_OVERLAP #a #b']],
    ];
    const run = async (html, options) => {
      await page.setContent(`<style>* { margin: 0 } body { font: 16px/1.4 sans-serif }</style>${html}`);
      const snapshots = await capture(page, { viewports: [390] });
      return { snapshots, found: audit(snapshots, options).findings.map((f) => `${f.kind} ${f.nodeId} ${f.secondaryNodeId}`) };
    };
    for (const [name, html, expected] of cases) assert.deepEqual((await run(html)).found, expected, name);

    assert.deepEqual((await run(hero(title + photo()), { rules: { TEXT_OCCLUDED: false } })).found, ['UNINTENDED_OVERLAP #photo #title']);
    const visible = (await run(hero(photo() + title))).snapshots;
    const behind = (await run(hero(title + photo()))).snapshots;
    assert.deepEqual(diff(visible, behind).findings.map((f) => f.kind), ['OVERLAP']);
    const unnamed = (await run(hero('<h1>Sale</h1><div id="photo"></div>').replace('#title', 'h1'))).snapshots;
    const shifted = (await run(`<section></section>${hero('<h1>Sale</h1><div id="photo"></div>').replace('#title', 'h1')}`)).snapshots;
    assert.deepEqual(diff(unnamed, shifted).findings.filter((f) => f.kind === 'OVERLAP'), [], 'hidden before and after');

    // Every row is a candidate here. Hit testing used to take 22 s on 1,500 of them.
    await page.setContent(`<style>* { margin: 0 }</style>${'<div style="position: relative; height: 30px; margin-top: -6px; background: #eee"><p>Text that is long enough to wrap onto a second line here</p></div>'.repeat(500)}`);
    const started = performance.now();
    await capture(page, { viewports: [390] });
    assert.ok(performance.now() - started < 3000, `took ${Math.round(performance.now() - started)}ms`);

    // An open modal makes the page inert, which must not turn text on a photo into a new overlap.
    await page.setContent(`${hero(photo() + title)}<dialog id="m">Hi</dialog>`);
    const closed = await capture(page, { viewports: [390] });
    await page.evaluate(() => document.querySelector('#m').showModal());
    assert.deepEqual(diff(closed, await capture(page, { viewports: [390] })).findings, []);

    await page.setContent(`<style>* { margin: 0 }</style><div style="height: 2500px"></div>${next('background: #eee')}<div style="height: 2500px"></div>`);
    await page.evaluate(() => {
      document.adoptedStyleSheets = [];
      document.querySelector('#next').style.pointerEvents = 'none';
      scrollTo(0, 700);
    });
    await page.waitForTimeout(100);
    await page.evaluate(() => {
      window.scrolls = 0; // menus close on scroll
      for (const target of [window, document]) target.addEventListener('scroll', () => window.scrolls++, true);
    });
    const [measured] = await capture(page, { viewports: [390] });
    assert.ok(measured.nodes.some((n) => n.occludedBy), 'text further down was checked');
    await page.waitForTimeout(100);
    assert.equal(await page.evaluate(() => window.scrolls), 0, 'no scroll event reaches the page');
    const state = () => page.evaluate(() => [scrollY, document.adoptedStyleSheets.length, getComputedStyle(document.querySelector('#next')).pointerEvents]);
    assert.deepEqual(await state(), [700, 0, 'none'], 'leaves the page as it was');
  });

  it('warns about words split over lines, but not where a break is allowed', async () => {
    const box = (html, style = '') => `<h1 id="t" style="width: 90px; font: 32px sans-serif; overflow-wrap: anywhere; ${style}">${html}</h1>`;
    const cases = [
      ['narrow heading', box('Extraordinary craftsmanship'), 'Extraordinary'],
      ['later word, punctuation, nested element', box('Our <em>(“extraordinary”)</em>'), 'extraordinary'],
      ['break-all', box('Remarkable', 'overflow-wrap: normal; word-break: break-all'), 'Remarkable'],
      ['part of a hyphenated word', box('Re-extraordinary'), 'extraordinary'],
      ['with an apostrophe', box("Photographer's"), "Photographer's"],
      ['word over inline elements that does break', box('<b>Ex</b>traordinary'), 'traordinary'],
      ['breaks at spaces', box('One two six ten'), null],
      ['fits', box('Extraordinary', 'width: 400px'), null],
      ['overflows instead', box('Extraordinary', 'overflow-wrap: normal'), null],
      ['hyphen', box('Self-made'), null],
      ['soft hyphen', box('Extra&shy;ordi&shy;nary'), null],
      ['soft hyphen, then a real break', box('Extra&shy;ordinarily'), 'ordinarily'],
      ['visually hidden label', box('<span style="display: block; width: 1px; height: 1px; overflow: hidden">Extraordinary</span>Hi'), null],
      ['label clipped away', box('<span style="display: block; width: 20px; height: 0; overflow: hidden">Extraordinary</span>Hi'), null],
      ['wbr', box('Extra<wbr>ordi<wbr>nary'), null],
      ['word over inline elements', box('<b>Ex</b>tra'), null],
      ['hyphens: auto', `<div lang="en">${box('Extraordinary', 'hyphens: auto')}</div>`, null],
      ['Chinese', box('我们设计平静耐用的家具'), null],
      ['Japanese', box('アクセシビリティ'), null],
      ['Korean', box('안녕하세요여러분'), null],
      ['Thai', box('ภาษาไทยไม่มีช่องว่าง'), null],
      ['URL', box('example.com/extraordinary'), null],
      ['identifier', box('getElementById user_identifier'), null],
      ['hash', box('9f86d081884c7d659a2f'), null],
      ['very long token', box('abcdefghijklmnopqrstuvwxyzabcdefghij'), null],
      ['code', box('<code>extraordinary</code>'), null],
      ['highlighted code', box('Hi').replace('<h1', '<pre style="white-space: pre-wrap"><code><h1').replace('Hi', '<span>extraordinary</span>') + '</code></pre>', null],
      ['tightly set lines', box('Extraordinary', 'width: 130px; line-height: 1'), 'Extraordinary'],
      ['drop cap', '<style>#t::first-letter { font-size: 60px; float: left }</style>' + box('Hello', 'width: 300px'), null],
    ];
    for (const [name, html, expected] of cases) {
      await page.setContent(`<style>* { margin: 0 }</style>${html}`);
      const report = audit(await capture(page, { viewports: [390] }), { rules: ['BROKEN_WORD'] });
      assert.deepEqual(report.findings.map((f) => [f.metrics.word, f.severity, f.nodeId]), expected ? [[expected, 'warning', '#t']] : [], name);
      assert.equal(report.ok, true, name);
    }
  });

  it('warns about sections that collapse because their content is missing', async () => {
    const next = '<section style="height: 200px"><h2>Contact</h2></section>';
    const cases = [
      ['empty list', '<section id="s"><div class="list"></div></section>', ['#s']],
      ['landmark by role', '<div role="complementary" id="s"></div>', ['#s']],
      ['only the outermost', '<main id="s"><section></section></main>', ['#s']],
      ['only a heading for screen readers', '<section id="s"><h2 style="position: absolute; width: 1px; height: 1px; overflow: hidden">Reviews</h2></section>', ['#s']],
      ['only a skip link', '<header><a href="#" style="position: absolute; left: -9999px">Skip</a></header>', []],
      ['only a visually hidden link', '<nav><a href="#" style="position: absolute; width: 1px; height: 1px; overflow: hidden">Skip</a></nav>', []],
      ['closed message', '<aside style="max-height: 0; overflow: hidden">Your cart was updated</aside>', []],
      ['plain div', '<div id="s"><div></div></div>', []],
      ['with content', '<section>Text</section>', []],
      ['hidden', '<section style="display: none"></section><section style="visibility: hidden"></section><section aria-hidden="true" data-spatial-ignore></section>', []],
      ['content shown out of flow', '<section style="position: relative"><p style="position: absolute">Text</p></section>', []],
      ['closed accordion', '<section style="height: 0; overflow: hidden"><p>Text</p></section>', []],
      ['menu hidden at this width', '<nav><ul style="display: none"><li>Home</li></ul></nav>', []],
      ['closed menu', '<nav><div aria-hidden="true"></div></nav>', []],
      ['waiting for messages', '<section aria-live="polite"></section><section><div aria-live="polite"></div></section>', []],
      ['loading', '<section aria-busy="true"></section>', []],
      ['overlay container', '<section style="position: fixed; top: 0"></section>', []],
    ];
    const snap = async (html) => {
      await page.setContent(`<style>* { margin: 0 }</style>${html}${next}`);
      return capture(page, { viewports: [390] });
    };
    for (const [name, html, expected] of cases) {
      const report = audit(await snap(html));
      assert.deepEqual(report.findings.map((f) => `${f.kind} ${f.severity} ${f.nodeId}`), expected.map((id) => `SECTION_COLLAPSE warning ${id}`), name);
    }

    const full = await snap('<section id="s"><p>Great chair</p></section>');
    const empty = await snap('<section id="s"></section>');
    const collapsed = diff(full, empty).findings.filter((f) => f.kind === 'SECTION_COLLAPSE');
    assert.deepEqual(collapsed.map((f) => [f.nodeId, f.severity, f.metrics.beforeHeightPx > 10]), [['#s', 'warning', true]]);
    assert.deepEqual(diff(empty, empty).findings, []);
    assert.deepEqual(diff(full, await snap('')).findings.filter((f) => f.kind === 'SECTION_COLLAPSE'), [], 'a section that is gone');
  });

  it('looks through a wrapper that clips the whole page', async () => {
    const buy = '<main><button id="buy" style="display: block; width: 140px; height: 44px; margin-left: 330px">Buy now</button></main>';
    const slides = '<div style="display: flex; width: 900px"><p style="width: 450px">One</p><p style="width: 450px">Two</p></div>';
    const filler = '<p>Text that fits</p>';
    const named = ['HORIZONTAL_OVERFLOW #buy 80'];
    const cases = [
      ['no wrapper', `<div>${buy}</div>`, named],
      ['clip', `<div style="overflow-x: clip">${buy}</div>`, named],
      ['hidden, nested in app roots, beside a script and a fixed bar', `<div id="root"><div style="display: contents"><div style="overflow: hidden">${buy}</div></div></div><script></script><i style="position: fixed; top: 0">x</i>`, named],
      ['nowrap text sticking out', '<div style="overflow-x: hidden"><p id="t" style="white-space: nowrap"><b style="display: inline-block; width: 420px">x</b>yy</p></div>', /^HORIZONTAL_OVERFLOW #t [34]\d/],
      ['carousel', `<div style="overflow-x: hidden">${filler}<section style="overflow: hidden; width: 100%"><div style="width: 100%; overflow-x: auto">${slides}</div></section></div>`, []],
      ['clipping section among others', `${filler}<section id="s" style="overflow: hidden">${buy}</section>`, ['CONTAINER_CLIP #s 80']],
      ['narrow clipping box', `<div id="s" style="overflow: hidden; width: 300px"><button style="width: 340px">x</button></div>`, ['CONTAINER_CLIP #s 40']],
      ['drawer parked on the right', `<div style="overflow-x: hidden; position: relative; height: 300px">${filler}<aside style="position: absolute; top: 0; left: 100%; width: 280px"><a href="#">Menu</a></aside></div>`, []],
      ['slider that only the wrapper clips', `<div style="overflow-x: hidden">${filler}<div style="transform: translate3d(0, 0, 0)">${slides}</div></div>`, []],
      ['row that does not wrap', `<div style="overflow-x: hidden"><div id="r" style="display: flex"><p id="a" style="flex: 0 0 300px">A</p><p id="b" style="flex: 0 0 300px; text-align: right">B</p></div></div>`, ['HORIZONTAL_OVERFLOW #b 210']],
      ['half-open drawer', `<div style="overflow-x: hidden; position: relative; height: 300px">${filler}<aside id="d" style="position: absolute; top: 0; left: 300px; width: 280px; text-align: right">Menu</aside></div>`, ['HORIZONTAL_OVERFLOW #d 190']],
      ['image replacement', `<div style="overflow-x: hidden">${filler}<a href="#" style="display: block; width: 120px; height: 40px; text-indent: -9999px">Acme</a></div>`, []],
      ['text in the wrapper itself', '<div id="w" style="overflow-x: hidden">AVeryLongUnbreakableTokenAVeryLongUnbreakableTokenAVeryLongUnbreakableToken</div>', /^HORIZONTAL_OVERFLOW #w [1-9]/],
      ['cut off below the fold', `<div id="w" style="height: 100vh; overflow: hidden">${filler}<div style="height: 1000px"></div><p style="width: 40px; height: 10px">Text that spills</p>${filler}</div>`, /^CONTAINER_CLIP #w 0/],
      ['decorative shape', `<div style="overflow-x: hidden; position: relative; height: 300px">${filler}<i style="position: absolute; top: 0; right: -120px; width: 300px; height: 300px; background: pink"></i></div>`, []],
      ['cut off vertically', '<div id="w" style="overflow: hidden; height: 50px"><p style="height: 90px">x</p></div>', ['CONTAINER_CLIP #w 0']],
    ];
    for (const [name, html, expected] of cases) {
      await page.setContent(`<style>* { margin: 0; padding: 0 }</style>${html}`);
      const { findings } = audit(await capture(page, { viewports: [390] }));
      const actual = findings.map((f) => `${f.kind} ${f.nodeId} ${Math.round(f.metrics.overflowRightPx ?? f.metrics.clipXPx)}`);
      if (expected instanceof RegExp) assert.ok(actual.length > 0 && actual.every((a) => expected.test(a)), `${name}: ${actual}`);
      else assert.deepEqual(actual, expected, name);
    }

    // A scrollbar that takes up space, as in a visible window, makes the wrapper narrower than the viewport.
    const headed = await launchChromium({ ignoreDefaultArgs: ['--hide-scrollbars'] });
    try {
      const own = await headed.newPage({ viewport: { width: 390, height: 900 } });
      await own.setContent(`<style>* { margin: 0 } ::-webkit-scrollbar { width: 15px }</style><div style="overflow-x: hidden">${buy}<div style="height: 2000px"></div></div>`);
      assert.ok(await own.evaluate(() => document.documentElement.clientWidth < innerWidth));
      assert.deepEqual(audit(await capture(own, { viewports: [390] })).findings.map((f) => `${f.kind} ${f.nodeId}`), ['HORIZONTAL_OVERFLOW #buy']);
    } finally {
      await headed.close();
    }

    const at = async (margin) => {
      await page.setContent(`<style>* { margin: 0 }</style><div style="overflow-x: clip"><button id="buy" style="width: 140px; margin-left: ${margin}px">Buy</button></div>`);
      return capture(page, { viewports: [390] });
    };
    assert.deepEqual(diff(await at(20), await at(330)).findings.map((f) => `${f.kind} ${f.nodeId}`), ['BREAKPOINT_OVERFLOW #buy']);
  });

  it('names elements by the attributes the caller prefers', async () => {
    const html = '<div id="card" style="width: 600px"><div data-testid="buttonContent" id="signup-button" data-component-id="cta" style="width: 900px; height: 40px">Join</div></div>';
    const names = async (body, options) => {
      await page.setContent(`<style>* { margin: 0 }</style>${body}`);
      const [{ nodes }] = await capture(page, { viewports: [390], ...options });
      return nodes.map((n) => n.id);
    };
    assert.deepEqual(await names(html), ['#card', '[data-testid="buttonContent"]']);
    assert.deepEqual(await names(html, { idAttributes: ['id', 'data-testid'] }), ['#card', '#signup-button']);
    assert.deepEqual(await names(html, { idAttributes: ['data-component-id'] }), ['div:nth-of-type(1)', '[data-component-id="cta"]']);

    const heading = '<h1>Total <strong>of <span data-component-id="price">9</span></strong><svg><g id="icon"></g></svg></h1>';
    assert.ok((await names(heading, { idAttributes: ['data-component-id'] })).includes('[data-component-id="price"]'));

    const list = (...ids) => ids.map((id) => `<p data-testid="row" data-component-id="${id}" style="width: ${id === 'b' ? 'var(--b)' : '90px'}">${id}</p>`).join('');
    const snap = async (body) => { await names(body); return capture(page, { viewports: [390], idAttributes: ['data-component-id'] }); };
    const before = await snap(`<main style="--b: 90px">${list('a', 'b')}</main>`);
    const after = await snap(`<main style="--b: 500px">${list('b', 'a')}</main>`);
    const overflow = diff(before, after).findings.filter((f) => f.kind === 'BREAKPOINT_OVERFLOW');
    assert.deepEqual(overflow.map((f) => f.nodeId), ['[data-component-id="b"]']);

    await page.setContent(html);
    const journey = await runJourney(page, { viewports: [390], idAttributes: ['id'], steps: [{ name: 'a' }] });
    assert.ok(journey.steps[0].audit.findings.some((f) => f.nodeId === '#signup-button'));
    for (const idAttributes of [[], 'id', ['x"]']]) await assert.rejects(capture(page, { idAttributes }), /idAttributes must be a list/);
  });

  it('runs beforeCapture at each viewport, measures its effect, and restores the size if it throws', async () => {
    const banner = '<div id="page"><div id="banner" style="width: 900px; height: 40px">Cookies</div></div>';
    const own = await browser.newPage({ viewport: { width: 1000, height: 700 } });
    try {
      const calls = [];
      const beforeCapture = async (p, viewport) => {
        calls.push([viewport, await p.evaluate(() => innerWidth)]);
        // The animation has to finish before measuring: the layout settles again after the hook.
        await p.evaluate(() => document.querySelector('#banner').animate([{ width: '900px' }, { width: '100px' }], { duration: 150, fill: 'forwards' }));
      };
      const expected = [[{ id: 'desktop-1280', width: 1280, height: 900 }, 1280], [{ id: 'phone', width: 390, height: 800 }, 390]];
      const viewports = [1280, { id: 'phone', width: 390, height: 800 }];

      await own.setContent(banner);
      assert.equal((await auditPage(own, { viewports })).ok, false, 'overflows without the hook');
      const snapshots = await capture(own, { viewports, beforeCapture });
      assert.deepEqual(calls.splice(0), expected);
      assert.deepEqual(snapshots.map((s) => s.nodes.find((n) => n.id === '#banner').rect.w), [100, 100]);

      await own.setContent(banner);
      assert.equal((await spatialMatchers.toPassSpatialAudit(own, { viewports, beforeCapture })).pass, true);
      assert.deepEqual(calls.splice(0), expected);
      assert.equal((await runJourney(own, { viewports, beforeCapture, steps: [{ name: 'a' }, { name: 'b' }] })).ok, true);
      assert.equal(calls.length, 4);

      await assert.rejects(capture(own, { viewports, beforeCapture: () => { throw new Error('hook failed'); } }), /hook failed/);
      assert.deepEqual(own.viewportSize(), { width: 1000, height: 700 });
      await assert.rejects(capture(own, { beforeCapture: 'close banner' }), /beforeCapture must be a function/);
    } finally {
      await own.close();
    }
  });

  it('captures boxes under display:contents, hidden parents and empty wrappers, and compares body-level siblings', async () => {
    const inspect = async (html, options = {}) => {
      await page.setContent(`<style>* { margin: 0 }</style>${html}`);
      const snapshots = await capture(page, { viewports: [1280], ...options });
      const report = audit(snapshots, { forbiddenText: ['LEAK'] });
      return { nodes: snapshots[0].nodes, found: report.findings.map((f) => `${f.kind} ${f.nodeId}`) };
    };
    const wide = '<div id="wide" style="width: 3000px; visibility: visible">x</div>';

    const contents = await inspect(`<div id="app"><div style="display: contents">LEAK${wide}</div></div>`);
    assert.deepEqual(contents.found, ['FORBIDDEN_TEXT #app', 'HORIZONTAL_OVERFLOW #wide']);
    assert.equal(contents.nodes.find((n) => n.id === '#wide').parentId, '#app');

    const hidden = await inspect(`<div id="app" style="visibility: hidden">LEAK${wide}</div>`);
    assert.deepEqual(hidden.found, ['HORIZONTAL_OVERFLOW #wide']);
    const empty = await inspect(`<div id="zero" style="width: 0; height: 0">${wide}</div>`);
    assert.deepEqual(empty.found, ['HORIZONTAL_OVERFLOW #wide']);
    assert.equal((await inspect('<div style="visibility: hidden"><p>gone</p></div><div></div>')).nodes.filter((n) => !n.rect.w).length, 0);

    const overlap = await inspect('<header id="a" style="height: 80px"></header><section id="b" style="margin-top: -50px; height: 100px"></section>');
    assert.deepEqual(overlap.found, ['UNINTENDED_OVERLAP #a']);

    const ignored = await inspect(`<div class="ad">${wide}</div>`, { ignoreSelectors: ['.ad'] });
    assert.deepEqual(ignored.found, [], 'ignoring an element ignores its contents');
  });

  it('journey.html runs multi-step runJourney: clean idle -> POPOVER_CLIP -> fixed clean', async () => {
    await page.goto(`${baseUrl}/journey.html`, { waitUntil: 'load' });
    const journey = await runJourney(page, {
      viewports: [1280, 390],
      steps: [
        { name: 'idle' },
        { name: 'open-broken-menu', act: () => page.click('[data-testid="open-broken-menu"]') },
        { name: 'fix-menu', act: () => page.click('[data-testid="fix-menu"]') },
      ],
    });

    assert.equal(journey.steps.length, 3);
    assert.equal(journey.steps[0].ok, true, `idle should pass: ${JSON.stringify(journey.steps[0].audit.findings)}`);
    assert.equal(journey.steps[1].ok, false);
    assert.ok(journey.steps[1].audit.findings.some((f) => f.kind === 'POPOVER_CLIP'));
    assert.equal(journey.steps[2].ok, true, `fix-menu should pass: ${JSON.stringify(journey.steps[2].audit.findings)}`);
    assert.equal(journey.ok, false);
    assert.equal(spatialMatchers.toPassAllSteps(journey).pass, false);

    // Clean 2-step journey passes toPassAllSteps
    await page.goto(`${baseUrl}/journey.html`, { waitUntil: 'load' });
    const cleanJourney = await runJourney(page, {
      viewports: [1280, 390],
      steps: [
        { name: 'idle' },
        { name: 'fix-menu', act: () => page.click('[data-testid="fix-menu"]') },
      ],
    });
    assert.equal(cleanJourney.ok, true);
    assert.equal(spatialMatchers.toPassAllSteps(cleanJourney).pass, true);
  });
});

describe('CLI (cli.mjs) & Stdio MCP Server (mcp.mjs) E2E', () => {
  it('CLI audit, diff, and replay commands work end-to-end', async () => {
    // 1. CLI audit clean.html -> exit 0
    const cleanOut = await execFileAsync(process.execPath, [
      cliPath,
      'audit',
      `${baseUrl}/clean.html`,
      '--viewports',
      '1280,390',
      '--json',
    ]);
    const cleanReport = JSON.parse(cleanOut.stdout);
    assert.equal(cleanReport.ok, true);
    assert.equal(cleanReport.findings.length, 0);

    // 2. CLI audit popover-clip.html -> exit 1 with POPOVER_CLIP
    let failedCode = 0;
    let failedStdout = '';
    try {
      await execFileAsync(process.execPath, [
        cliPath,
        'audit',
        `${baseUrl}/popover-clip.html`,
        '--viewports',
        '1280',
        '--json',
      ]);
    } catch (err) {
      failedCode = err.code;
      failedStdout = err.stdout;
    }
    assert.equal(failedCode, 1);
    const brokenReport = JSON.parse(failedStdout);
    assert.ok(brokenReport.findings.some((f) => f.kind === 'POPOVER_CLIP'));

    // 3. CLI diff & replay
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'spatial-cli-'));
    try {
      await page.goto(`${baseUrl}/coincidental-align.html`, { waitUntil: 'load' });
      const bSnaps = await capture(page, { viewports: [1280] });
      await page.click('#shift-header');
      const aSnaps = await capture(page, { viewports: [1280] });

      const bPath = path.join(tmpDir, 'before.json');
      const aPath = path.join(tmpDir, 'after.json');
      fs.writeFileSync(bPath, JSON.stringify(bSnaps));
      fs.writeFileSync(aPath, JSON.stringify(aSnaps));

      const diffOut = await execFileAsync(process.execPath, [cliPath, 'diff', bPath, aPath, '--json']);
      const diffJson = JSON.parse(diffOut.stdout);
      assert.equal(diffJson.ok, true);

      const recDir = path.join(tmpDir, 'rec');
      saveRecording(recDir, { name: 'cli-rec', steps: [{ name: 'clean', snapshots: bSnaps }] });
      const replayOut = await execFileAsync(process.execPath, [cliPath, 'replay', recDir, '--json']);
      const replayJson = JSON.parse(replayOut.stdout);
      assert.equal(replayJson.ok, true);
      assert.equal(replayJson.verifiedBlobs, 1);
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('MCP server completes stdio JSON-RPC handshake and executes spatial_audit & spatial_diff', async () => {
    const child = spawn(process.execPath, [mcpPath], { stdio: ['pipe', 'pipe', 'pipe'] });
    const rl = readline.createInterface({ input: child.stdout });
    const pending = [];
    rl.on('line', (line) => {
      const next = pending.shift();
      if (next) next(JSON.parse(line));
    });

    const sendRpc = (msg) => {
      const p = new Promise((resolve) => pending.push(resolve));
      child.stdin.write(JSON.stringify(msg) + '\n');
      return p;
    };

    try {
      const init = await sendRpc({
        jsonrpc: '2.0',
        id: 1,
        method: 'initialize',
        params: { protocolVersion: '2024-11-05', capabilities: {}, clientInfo: { name: 'test', version: '0.1' } },
      });
      assert.equal(init.result.serverInfo.name, 'spatial-check');

      const tools = await sendRpc({ jsonrpc: '2.0', id: 2, method: 'tools/list', params: {} });
      assert.deepEqual(
        tools.result.tools.map((t) => t.name),
        ['spatial_audit', 'spatial_diff'],
      );

      const t0 = performance.now();
      const auditCall = await sendRpc({
        jsonrpc: '2.0',
        id: 3,
        method: 'tools/call',
        params: {
          name: 'spatial_audit',
          arguments: { url: `${baseUrl}/popover-clip.html`, viewports: [1280] },
        },
      });
      const firstCallMs = Math.round(performance.now() - t0);
      assert.equal(auditCall.result.isError, false);
      const auditPayload = JSON.parse(auditCall.result.content[0].text);
      assert.equal(auditPayload.ok, false);
      assert.ok(auditPayload.findings.some((f) => f.k === 'POPOVER_CLIP'));

      // Warm second call reuses headless browser + page
      const t1 = performance.now();
      const warmCall = await sendRpc({
        jsonrpc: '2.0',
        id: 4,
        method: 'tools/call',
        params: {
          name: 'spatial_audit',
          arguments: { url: `${baseUrl}/clean.html`, viewports: [1280, 390] },
        },
      });
      const warmCallMs = Math.round(performance.now() - t1);
      console.log(`[benchmark] MCP spatial_audit cold=${firstCallMs}ms, warm=${warmCallMs}ms`);
      assert.equal(warmCall.result.isError, false);
      const warmPayload = JSON.parse(warmCall.result.content[0].text);
      assert.equal(warmPayload.ok, true);

      // spatial_diff over live URL with afterAction
      const diffCall = await sendRpc({
        jsonrpc: '2.0',
        id: 5,
        method: 'tools/call',
        params: {
          name: 'spatial_diff',
          arguments: {
            url: `${baseUrl}/coincidental-align.html`,
            viewports: [1280],
            afterAction: '#shift-header',
          },
        },
      });
      assert.equal(diffCall.result.isError, false);
      const diffPayload = JSON.parse(diffCall.result.content[0].text);
      assert.equal(diffPayload.ok, true);
      assert.equal(diffPayload.total, 0);
    } finally {
      rl.close();
      child.stdin.end();
      await new Promise((resolve) => child.once('exit', resolve));
    }
  });
});
