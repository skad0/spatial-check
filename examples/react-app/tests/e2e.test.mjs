import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';

import {
  diff,
  formatHtmlReport,
  formatJunitXml,
  formatSarif,
  replayRecording,
} from '@spatial-check/core';
import {
  auditPage,
  capture,
  launchChromium,
  runJourney,
  spatialMatchers,
} from '@spatial-check/core/playwright';
import { createWebDriver } from '@spatial-check/driver-web';
import {
  formatStateflowCompact,
  formatStateflowHtmlReport,
  formatStateflowJunitXml,
  formatStateflowSarif,
  parseStateflowFile,
  runStateflow,
} from '@spatial-check/stateflow';
import hooks, { seedLog } from './ui/workspace.hooks.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const appRoot = path.resolve(__dirname, '..');
const distDir = path.join(appRoot, 'dist');
const resultsDir = path.join(appRoot, 'test-results');
const specPath = path.join(__dirname, 'ui/workspace.ui');

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
};

function startStaticDistServer() {
  if (!fs.existsSync(path.join(distDir, 'index.html'))) {
    throw new Error('Built React app not found in dist/. Run `npm run build` first.');
  }
  const server = http.createServer((req, res) => {
    const cleanPath = (req.url || '/').split('?')[0];
    const rel = cleanPath === '/' ? 'index.html' : cleanPath.replace(/^\/+/, '');
    let filePath = path.resolve(distDir, rel);
    if (!filePath.startsWith(distDir) || !fs.existsSync(filePath) || !fs.statSync(filePath).isFile()) {
      // SPA fallback to index.html
      filePath = path.join(distDir, 'index.html');
    }
    const ext = path.extname(filePath).toLowerCase();
    res.writeHead(200, { 'Content-Type': MIME_TYPES[ext] || 'application/octet-stream' });
    fs.createReadStream(filePath).pipe(res);
  });
  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address();
      resolve({ server, baseUrl: `http://127.0.0.1:${port}` });
    });
  });
}

describe('PulseBoard React 19 App — Full Multi-Step spatial-check + Stateflow E2E Suite', () => {
  let server;
  let baseUrl;
  let browser;

  before(async () => {
    fs.rmSync(resultsDir, { recursive: true, force: true });
    fs.mkdirSync(resultsDir, { recursive: true });
    ({ server, baseUrl } = await startStaticDistServer());
    browser = await launchChromium();
  });

  after(async () => {
    if (browser) await browser.close().catch(() => {});
    if (server) server.close();
  });

  it('1. explores all 12 React states & 25 transitions (smart strategy across 1280/768/390) + emits HTML, JUnit, SARIF & SHA-256 recording', async () => {
    const ir = parseStateflowFile(specPath);
    ir.baseUrl = baseUrl;

    const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
    try {
      const driver = createWebDriver({ page });
      const recordDir = path.join(resultsDir, 'recordings');
      const screenshotDir = path.join(resultsDir, 'shots');

      const result = await runStateflow(ir, driver, {
        strategy: 'smart',
        hooks,
        recordDir,
        screenshotDir,
      });

      assert.equal(result.ok, true, `Expected clean Stateflow run, got: ${formatStateflowCompact(result)}`);
      assert.equal(result.stats.coveredStates, 12);
      assert.equal(result.stats.coveredTransitions, 25);
      assert.equal(result.totalGeometryFindings, 0);
      assert.equal(result.totalSemanticFailures, 0);
      assert.ok(result.screenshotsCaptured >= 2, 'Expected opt-in screenshots on UpgradeStep3_Review & UpgradeSuccess');
      assert.ok(seedLog.length >= 1, 'Expected companion hook seedWorkspace() to execute');
      assert.ok(result.recording && result.recording.blobCount > 0);

      // Write all 3 CI reports (HTML, JUnit XML, GitHub SARIF 2.1.0)
      const htmlPath = path.join(resultsDir, 'stateflow-report.html');
      const junitPath = path.join(resultsDir, 'junit.xml');
      const sarifPath = path.join(resultsDir, 'results.sarif');

      fs.writeFileSync(htmlPath, formatStateflowHtmlReport(result, { ir }), 'utf8');
      fs.writeFileSync(junitPath, formatStateflowJunitXml(result), 'utf8');
      fs.writeFileSync(sarifPath, formatStateflowSarif(result, { ir, specPath }), 'utf8');

      assert.match(fs.readFileSync(htmlPath, 'utf8'), /PulseBoardReact/);
      assert.match(fs.readFileSync(junitPath, 'utf8'), /failures="0"/);
      const sarif = JSON.parse(fs.readFileSync(sarifPath, 'utf8'));
      assert.equal(sarif.version, '2.1.0');
      assert.equal(sarif.runs[0].results.length, 0);
    } finally {
      await page.close();
    }
  });

  it('2. runs explicit multi-step user journeys (upgrade_checkout + team_invite_flow)', async () => {
    const ir = parseStateflowFile(specPath);
    ir.baseUrl = baseUrl;

    const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
    try {
      const driver = createWebDriver({ page });

      const checkout = await runStateflow(ir, driver, {
        strategy: 'explicit',
        flowName: 'upgrade_checkout',
        hooks,
        screenshotDir: path.join(resultsDir, 'flow-shots'),
      });
      assert.equal(checkout.ok, true, formatStateflowCompact(checkout));
      assert.deepEqual(
        checkout.runs[0].steps.map((s) => s.state),
        [
          'Overview',
          'UpgradeStep1_Plan',
          'UpgradeStep2_Billing',
          'UpgradeStep2_PromoApplied',
          'UpgradeStep3_Review',
          'UpgradeSuccess',
          'Overview',
        ],
      );

      const invite = await runStateflow(ir, driver, {
        strategy: 'explicit',
        flowName: 'team_invite_flow',
        hooks,
      });
      assert.equal(invite.ok, true, formatStateflowCompact(invite));
      assert.deepEqual(
        invite.runs[0].steps.map((s) => s.state),
        ['Overview', 'TeamView', 'InviteDrawer', 'TeamMemberInvited', 'Overview'],
      );
    } finally {
      await page.close();
    }
  });

  it('3. replays the saved SHA-256 recording offline (<200ms, zero browser) and exports core HTML/JUnit/SARIF', () => {
    const recordDir = path.join(resultsDir, 'recordings');
    const replayed = replayRecording(recordDir);
    assert.equal(replayed.ok, true);
    assert.equal(replayed.totalFindings, 0);
    assert.ok(replayed.verifiedBlobs > 0);

    // Core formatters work directly on ReplayResult too
    assert.match(formatHtmlReport(replayed, { title: 'PulseBoard Replay' }), /PASS/);
    assert.match(formatJunitXml(replayed), /failures="0"/);
    assert.equal(JSON.parse(formatSarif(replayed)).runs[0].results.length, 0);
  });

  it('4. integrates directly with Playwright matchers, capture(), diff(), and runJourney()', async () => {
    const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
    try {
      await page.goto(baseUrl, { waitUntil: 'load' });

      const auditMatch = await spatialMatchers.toPassSpatialAudit(page, {
        viewports: [1280, 768, 390],
        minTargetPx: 24,
        forbiddenText: [/\{\{[^}]+\}\}/],
      });
      assert.equal(auditMatch.pass, true, auditMatch.message());

      const beforeSnaps = await capture(page, { viewports: [1280, 390] });
      await page.getByRole('button', { name: 'Actions' }).click();
      const afterSnaps = await capture(page, { viewports: [1280, 390] });
      const diffMatch = spatialMatchers.toHaveNoSpatialRegressions(diff(beforeSnaps, afterSnaps));
      assert.equal(diffMatch.pass, true, diffMatch.message());
      await page.keyboard.press('Escape');

      const journey = await runJourney(page, {
        viewports: [1280, 390],
        steps: [
          { name: 'overview' },
          {
            name: 'invoices-tab',
            act: async (p) => { await p.getByRole('tab', { name: 'Invoices' }).click(); },
            diffFromPrev: true,
          },
          {
            name: 'team-tab',
            act: async (p) => { await p.getByRole('tab', { name: 'Team' }).click(); },
            diffFromPrev: true,
          },
        ],
      });
      const journeyMatch = spatialMatchers.toPassAllSteps(journey);
      assert.equal(journeyMatch.pass, true, journeyMatch.message());
    } finally {
      await page.close();
    }
  });

  it('5. catches real React regressions via ?bug= modes (overflow, popover-clip, peer-asymmetry, template-leak, tiny-target & semantic wizard break)', async () => {
    const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
    try {
      // 5a. Mobile-only HORIZONTAL_OVERFLOW (passes 1280, fails 390)
      await page.goto(`${baseUrl}/?bug=mobile-overflow`, { waitUntil: 'load' });
      const mobileRep = await auditPage(page, { viewports: [1280, 390] });
      assert.equal(mobileRep.ok, false);
      assert.ok(mobileRep.findings.some((f) => f.kind === 'HORIZONTAL_OVERFLOW' && f.viewportId === 'mobile-390'));
      assert.equal(mobileRep.findings.some((f) => f.viewportId === 'desktop-1280'), false);

      // 5b. POPOVER_CLIP when header has overflow:hidden
      await page.goto(`${baseUrl}/?bug=popover-clip`, { waitUntil: 'load' });
      await page.getByRole('button', { name: 'Actions' }).click();
      const popRep = await auditPage(page, { viewports: [1280] });
      assert.equal(popRep.ok, false);
      assert.ok(popRep.findings.some((f) => f.kind === 'POPOVER_CLIP'));

      // 5c. PEER_ASYMMETRY across KPI cards
      await page.goto(`${baseUrl}/?bug=peer-asymmetry`, { waitUntil: 'load' });
      const peerRep = await auditPage(page, { viewports: [1280] });
      assert.equal(peerRep.ok, false);
      assert.ok(peerRep.findings.some((f) => f.kind === 'PEER_ASYMMETRY'));

      // 5d. FORBIDDEN_TEXT ({{invoice.raw_id}} template leak)
      await page.goto(`${baseUrl}/?bug=template-leak`, { waitUntil: 'load' });
      const leakRep = await auditPage(page, { viewports: [1280], forbiddenText: [/\{\{[^}]+\}\}/] });
      assert.equal(leakRep.ok, false);
      assert.ok(leakRep.findings.some((f) => f.kind === 'FORBIDDEN_TEXT'));

      // 5e. TARGET_TOO_SMALL (18x18px button with minTargetPx: 24)
      await page.goto(`${baseUrl}/?bug=tiny-target`, { waitUntil: 'load' });
      const targetRep = await auditPage(page, { viewports: [1280], minTargetPx: 24 });
      assert.equal(targetRep.ok, false);
      assert.ok(targetRep.findings.some((f) => f.kind === 'TARGET_TOO_SMALL'));

      // 5f. SEMANTIC_MISSING in multi-step upgrade wizard (?bug=broken-wizard)
      const ir = parseStateflowFile(specPath);
      ir.baseUrl = baseUrl;
      // Point BootWorkspace's open "/" to /?bug=broken-wizard
      ir.setups.BootWorkspace = ir.setups.BootWorkspace.map((s) =>
        s.kind === 'action' && s.verbs?.includes('open') ? { ...s, url: '/?bug=broken-wizard' } : s,
      );
      const driver = createWebDriver({ page });
      const brokenWizard = await runStateflow(ir, driver, {
        strategy: 'explicit',
        flowName: 'upgrade_checkout',
        hooks,
        stopOnFirstFailure: true,
        assertTimeoutMs: 500, // the missing text never appears
        screenshotDir: path.join(resultsDir, 'bug-shots'),
      });
      assert.equal(brokenWizard.ok, false);
      assert.ok(brokenWizard.totalSemanticFailures >= 1);
      const sarif = JSON.parse(formatStateflowSarif(brokenWizard, { ir, specPath }));
      assert.ok(sarif.runs[0].results.some((r) => r.ruleId === 'SEMANTIC_MISSING'));
    } finally {
      await page.close();
    }
  });
});
