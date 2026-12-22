import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';

import { replayRecording } from '@spatial-check/core';
import { launchChromium } from '@spatial-check/core/playwright';
import { createWebDriver } from '@spatial-check/driver-web';
import { parseStateflowFile, runStateflow, runStateflowCli } from '../src/index.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '../../..');
const scenesDir = path.join(repoRoot, 'examples/scenes');
const checkoutSpec = path.join(repoRoot, 'examples/specs/checkout.ui');
const dashboardSpec = path.join(repoRoot, 'examples/specs/dashboard.ui');
const journeySpec = path.join(repoRoot, 'examples/specs/journey.ui');
const mobileShopSpec = path.join(repoRoot, 'examples/specs/mobile-shop.ui');

let server;
let baseUrl;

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
  baseUrl = `http://127.0.0.1:${server.address().port}`;
});

after(async () => {
  if (server) await new Promise((resolve) => server.close(resolve));
});

describe('Stateflow Live Chromium E2E — Real .ui Specs Against Served HTML Apps', () => {
  it('runs examples/specs/checkout.ui (smart strategy across 1280/768/390) with 0 defects and captures opt-in screenshot', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'stateflow-e2e-checkout-'));
    try {
      const ir = parseStateflowFile(checkoutSpec);
      ir.baseUrl = baseUrl;

      const driver = createWebDriver();
      const shotDir = path.join(tmpDir, 'shots');
      const recDir = path.join(tmpDir, 'rec');
      const result = await runStateflow(ir, driver, {
        strategy: 'smart',
        screenshotDir: shotDir,
        recordDir: recDir,
      });

      assert.equal(
        result.ok,
        true,
        `Expected checkout.ui to pass in real Chromium, got failures:\n${JSON.stringify(
          result.runs.flatMap((r) => r.steps.filter((s) => !s.ok)),
          null,
          2,
        )}`,
      );
      assert.equal(result.stats.coveredStates, 6);
      assert.equal(result.stats.coveredTransitions, result.stats.reachableTransitions);
      assert.ok(result.screenshotsCaptured >= 1, 'ConfirmDelete opt-in screenshot should be saved');
      const pngs = fs.readdirSync(shotDir).filter((f) => f.endsWith('.png'));
      assert.ok(pngs.length >= 1 && pngs.some((f) => f.includes('ConfirmDelete')));

      // Offline replay of the live Chromium recording passes with 0 browser!
      const replayed = replayRecording(recDir);
      assert.equal(replayed.ok, true);
      assert.ok(replayed.verifiedBlobs > 0);
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('runs examples/specs/journey.ui via CLI: smart catches POPOVER_CLIP + screenshot, clean_fix flow passes', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'stateflow-e2e-journey-'));
    try {
      const shotDir = path.join(tmpDir, 'fail-shots');
      let failBuf = '';
      const failCode = await runStateflowCli(
        ['run', journeySpec, '--base-url', baseUrl, '--screenshot-dir', shotDir, '--compact'],
        {
          stdout: { write: (s) => (failBuf += s) },
          stderr: { write: () => {} },
        },
      );
      assert.equal(failCode, 1);
      const compact = JSON.parse(failBuf);
      assert.equal(compact.ok, false);
      assert.ok(compact.failures.some((f) => f.k === 'POPOVER_CLIP' && f.state === 'BrokenMenu'));
      assert.ok(fs.readdirSync(shotDir).some((f) => f.includes('BrokenMenu') && f.endsWith('.png')));

      let okBuf = '';
      const okCode = await runStateflowCli(
        ['run', journeySpec, '--base-url', baseUrl, '--strategy', 'explicit', '--flow', 'clean_fix', '--compact'],
        {
          stdout: { write: (s) => (okBuf += s) },
          stderr: { write: () => {} },
        },
      );
      assert.equal(okCode, 0);
      assert.equal(JSON.parse(okBuf).ok, true);
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('runs examples/specs/dashboard.ui (with common.ui import) in real Chromium and validates mobile-shop.ui', async () => {
    // Validate mobile-shop.ui (imports common.ui)
    const mobileIr = parseStateflowFile(mobileShopSpec);
    assert.equal(mobileIr.validation.valid, true, JSON.stringify(mobileIr.validation.errors));

    // Run dashboard.ui live across 1280, 768, 390
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'stateflow-e2e-dash-'));
    try {
      const ir = parseStateflowFile(dashboardSpec);
      ir.baseUrl = baseUrl;
      const result = await runStateflow(ir, createWebDriver(), {
        strategy: 'smart',
        screenshotDir: path.join(tmpDir, 'shots'),
      });
      assert.equal(
        result.ok,
        true,
        `Expected dashboard.ui to pass, got: ${JSON.stringify(result.runs.flatMap((r) => r.steps.filter((s) => !s.ok)), null, 2)}`,
      );
      assert.equal(result.stats.coveredStates, 4);
      assert.equal(result.stats.coveredTransitions, result.stats.reachableTransitions);
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('isolates storage between runs of an owned browser, keeps an injected session, and loads each entry page once', async () => {
    let loads = 0;
    const app = http.createServer((req, res) => {
      if (req.url === '/') loads++;
      res.writeHead(200, { 'Content-Type': 'text/html', 'Set-Cookie': 'seen=1' });
      res.end(`<h1 id=h></h1><button onclick="localStorage.done = sessionStorage.done = 1; h.textContent = 'Done'">Finish</button>
        <button onclick="h.textContent = 'Other'">Skip</button>
        <script>h.textContent = localStorage.done || sessionStorage.done ? 'Done' : 'Start'</script>`);
    });
    await new Promise((resolve) => app.listen(0, '127.0.0.1', resolve));
    // Two terminal states force two runs from Home.
    const spec = `app T @ 1280\nbase "http://127.0.0.1:${app.address().port}"\nstate Home (open "/"):\n  see heading "Start"\n  -> click "Finish" => A\n  -> click "Skip" => B\nstate A:\n  see heading "Done"\nstate B:\n  see heading "Other"\n`;
    const browser = await launchChromium();
    try {
      const owned = await runStateflow(spec, createWebDriver());
      assert.equal(owned.ok, true, 'storage from run 1 must not reach run 2');
      assert.equal(owned.runs.length, 2);
      assert.equal(loads, 2, 'one load per run');

      const shots = fs.mkdtempSync(path.join(os.tmpdir(), 'stateflow-isolate-'));
      const kept = await runStateflow(spec, createWebDriver({ page: await browser.newPage() }), { screenshotDir: shots, assertTimeoutMs: 0 });
      assert.equal(kept.ok, false, 'an injected page keeps its session by default');
      fs.rmSync(shots, { recursive: true, force: true });
      const isolated = await runStateflow(spec, createWebDriver({ page: await browser.newPage(), isolate: true }));
      assert.equal(isolated.ok, true);
    } finally {
      await browser.close();
      await new Promise((resolve) => app.close(resolve));
    }
  });

  it('runs the whole flow at each viewport: mobile-only controls, menus that close on resize, and screenshots', async () => {
    const app = http.createServer((_req, res) => {
      res.writeHead(200, { 'Content-Type': 'text/html' });
      res.end(`<style>#burger { display: none } @media (max-width: 600px) { #burger { display: block } #links { display: none } }</style>
        <button id=burger onclick="menu.hidden = false">Open nav</button><button id=links onclick="menu.hidden = false">Links</button>
        <div id=menu role=menu hidden style="width: 420px; background: #eee"><button role=menuitem>Pricing</button></div>
        <script>addEventListener('resize', () => { menu.hidden = true })</script>`);
    });
    await new Promise((resolve) => app.listen(0, '127.0.0.1', resolve));
    const spec = (widths, button) => `app T @ ${widths}\nbase "http://127.0.0.1:${app.address().port}"\nstate Home (open "/"):\n  see button "${button}"\n  -> click "${button}" => Menu\nstate Menu:\n  see menu ["Pricing"]\n  -> press Tab => Still\nstate Still:\n  see menu ["Pricing"]\n`;
    const screenshotDir = fs.mkdtempSync(path.join(os.tmpdir(), 'stateflow-vp-'));
    try {
      const mobile = await runStateflow(spec('390', 'Open nav'), createWebDriver(), { screenshotDir });
      assert.equal(mobile.totalSemanticFailures + mobile.totalActionFailures, 0, 'a mobile-only control can be seen and clicked');
      assert.ok(mobile.totalGeometryFindings > 0, 'the open 420px menu is audited at 390px');

      const failed = mobile.runs[0].steps.find((s) => !s.ok);
      assert.deepEqual([...new Set(failed.audit.findings.map((f) => f.viewportId))], ['mobile-390']);
      assert.equal(fs.readFileSync(failed.screenshotPath).readUInt32BE(16), 390, 'screenshot shows the failing viewport');

      const both = await runStateflow(spec('1280, 390', 'Links'), createWebDriver({ actionTimeoutMs: 500 }), { screenshotDir, assertTimeoutMs: 0 });
      assert.deepEqual(both.runs.map((r) => r.viewport), [1280, 390]);
      assert.equal(both.runs[0].ok, true, 'the menu stays open for later steps');
      assert.equal(both.runs[1].steps.at(-1).actionError.kind, 'ACTION_FAILED');
      assert.equal(both.stats.coveredStates, 1, 'only Home is reached at every viewport');
    } finally {
      fs.rmSync(screenshotDir, { recursive: true, force: true });
      await new Promise((resolve) => app.close(resolve));
    }
  });

  it('scrolls sideways without scrolling down, and swipes the page when no target is named', async () => {
    const page = await (await launchChromium()).newPage({ viewport: { width: 400, height: 400 } });
    try {
      await page.setContent('<div style="width: 3000px; height: 3000px"></div><script>drags = []; for (const t of ["mousedown", "mouseup"]) addEventListener(t, (e) => drags.push(e.clientX))</script>');
      const driver = createWebDriver({ page });
      const position = () => page.evaluate(() => [scrollX, scrollY]);
      await driver.perform({ verb: 'scroll', direction: 'right' });
      assert.deepEqual(await position(), [300, 0]);
      await driver.perform({ verb: 'scroll', direction: 'left' });
      await driver.perform({ verb: 'scroll', direction: 'down' });
      assert.deepEqual(await position(), [0, 400]);
      await driver.perform({ verb: 'swipe', direction: 'left' });
      const [from, to] = await page.evaluate(() => drags);
      assert.ok(to < from, `${from} -> ${to}`);
    } finally {
      await page.context().browser().close();
    }
  });

  it('waits for async text and finite animations, and still fails when text never appears', async () => {
    const app = http.createServer((_req, res) => {
      res.writeHead(200, { 'Content-Type': 'text/html' });
      res.end(`<style>
          #panel { position: fixed; left: 0; top: 0; width: 200px; height: 100px; transform: translateX(-300px); transition: transform .4s }
          #panel.open { transform: none }
          #spin { width: 20px; height: 20px; animation: spin 1s linear infinite } @keyframes spin { to { rotate: 1turn } }
        </style>
        <main style="margin-left: 300px"><button onclick="setTimeout(() => { note.textContent = 'Saved' }, 150)">Save</button>
        <button onclick="panel.classList.add('open')">Open</button><p id=note></p><div id=spin></div></main>
        <div id=panel role=dialog aria-label=Panel>Panel</div>`);
    });
    await new Promise((resolve) => app.listen(0, '127.0.0.1', resolve));
    const spec = (assertion) => `app T @ 1280\nbase "http://127.0.0.1:${app.address().port}"\nstate Home (open "/"):\n  layout: none\n  see button "Save"\n  -> click "Save" => Saved\nstate Saved:\n  layout: none\n  see ${assertion}\n  -> click "Open" => Opened\nstate Opened:\n  see dialog "Panel"\n`;
    try {
      const result = await runStateflow(spec('"Saved"'), createWebDriver());
      assert.equal(result.ok, true, JSON.stringify(result.runs.flatMap((r) => r.steps.filter((s) => !s.ok))));
      const missing = await runStateflow(spec('"Never"'), createWebDriver(), { assertTimeoutMs: 300, screenshotDir: fs.mkdtempSync(path.join(os.tmpdir(), 'stateflow-wait-')) });
      assert.equal(missing.totalSemanticFailures, 1);
    } finally {
      await new Promise((resolve) => app.close(resolve));
    }
  });
});
