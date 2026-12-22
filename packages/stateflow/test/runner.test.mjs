import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';

import { replayRecording } from '@spatial-check/core';
import {
  TIER1_AUDIT_RULES,
  formatStateflowCompact,
  formatStateflowReport,
  runStateflow,
} from '../src/index.mjs';

function makeBox(id, parentId, x, y, w, h, extra = {}) {
  return {
    id,
    parentId,
    tag: 'div',
    role: null,
    label: id,
    rect: { x, y, w, h },
    viewportRect: { x, y, w, h },
    display: 'block',
    position: 'static',
    overflow: 'visible',
    overflowX: 'visible',
    overflowY: 'visible',
    scrollWidth: w,
    clientWidth: w,
    scrollHeight: h,
    clientHeight: h,
    isLeaf: true,
    isInteractive: false,
    isPopover: false,
    isFloating: false,
    ignored: false,
    peerGroup: null,
    gridRow: null,
    gridCol: null,
    gridRowTrackPx: null,
    textSnippet: '',
    ...extra,
  };
}

function createMockDriver({ platform = 'web', geometryTier = 'tier2-full-layout', bugInState = null } = {}) {
  let state = 'Idle';
  const performedVerbs = [];
  const screenshots = [];

  const semanticsByState = {
    Idle: [
      { role: 'heading', name: 'Order summary', text: 'Order summary' },
      { role: 'button', name: 'Pay now', text: 'Pay now' },
    ],
    MenuOpen: [
      { role: 'heading', name: 'Order summary', text: 'Order summary' },
      { role: 'menu', name: 'Actions menu', text: '' },
      { role: 'menuitem', name: 'Edit invoice', text: 'Edit invoice' },
      { role: 'menuitem', name: 'Delete', text: 'Delete' },
    ],
    DetailsOpen: [
      { role: 'heading', name: 'Shipping breakdown', text: 'Shipping breakdown' },
    ],
    ConfirmDelete: [
      { role: 'dialog', name: 'Delete invoice?', text: 'Delete invoice?' },
      { role: 'button', name: 'Confirm', text: 'Confirm' },
    ],
  };

  function geometryFor(vpW) {
    const base = [
      makeBox('title', 'main', 20, 20, 200, 32),
      makeBox('pay-btn', 'main', 20, 68, 120, 40, { isInteractive: true }),
    ];
    if (bugInState === state && bugInState === 'MenuOpen') {
      // Shift pay-btn right by 20px (causes ALIGNMENT_DRIFT!) + overflow on 390px
      base[1] = makeBox('pay-btn', 'main', 40, 68, 420, 40, { isInteractive: true });
    }
    return {
      viewportId: `vp-${vpW}`,
      viewportWidthPx: vpW,
      viewportHeightPx: 844,
      url: 'http://mock/checkout',
      nodes: base,
    };
  }

  return {
    performedVerbs,
    screenshots,
    capabilities: {
      platform,
      supportsViewportResize: platform === 'web',
      supportsHover: platform === 'web',
      supportsTouchTap: true,
      geometryTier,
      supportedAuditRules: geometryTier === 'tier1-bounds' ? [...TIER1_AUDIT_RULES] : undefined,
    },
    async start() {},
    async stop() {},
    async reset() {
      state = 'Idle';
    },
    async perform(step) {
      performedVerbs.push({ verb: step.verb, target: step.target, key: step.key });
      if (step.verb === 'open' || step.verb === 'wait') return;
      if (step.target?.text === 'Actions') state = 'MenuOpen';
      else if (step.target?.text === 'Expand details') state = 'DetailsOpen';
      else if (step.target?.text === 'Delete') state = 'ConfirmDelete';
      else if (step.key === 'Escape' || step.target?.kind === 'outside' || step.target?.text === 'Cancel' || step.target?.text === 'Collapse') {
        state = 'Idle';
      }
    },
    async observeSemantics() {
      if (bugInState === 'DetailsOpen-missing-text' && state === 'DetailsOpen') {
        return [{ role: 'heading', name: 'Error 500', text: 'Something went wrong' }];
      }
      return semanticsByState[state] || [];
    },
    async observeGeometry(viewports) {
      const vps = viewports || [390];
      return vps.map((w) => geometryFor(w));
    },
    async screenshot(outPath) {
      screenshots.push(outPath);
      return outPath;
    },
  };
}

const SPEC = `
app Checkout @ 1280, 390
base "http://mock"

always:
  layout: strict
  tap >= 24px

setup SeedAndOpen:
  do seedCart(items: 3)
  open "/checkout"

state Idle:
  entry: use SeedAndOpen
  see "Order summary", button "Pay now"
  not see "Something went wrong"
  -> click|tap "Actions"        => MenuOpen
  -> click|tap "Expand details" => DetailsOpen

state MenuOpen:
  see menu ["Edit invoice", "Delete"]
  keep: alignment, gaps
  -> press Escape | click outside => Idle
  -> click|tap "Delete"           => ConfirmDelete

state ConfirmDelete:
  see dialog "Delete invoice?", button "Confirm"
  capture screenshot
  -> click|tap "Cancel"           => Idle

state DetailsOpen:
  see "Shipping breakdown"
  -> click|tap "Collapse"         => Idle

flow smoke:
  Idle -> MenuOpen -> ConfirmDelete
`;

describe('Stateflow Dual Fast Oracle Runner & Capability-Tiered AppDriver', () => {
  it('runs smart strategy cleanly, executes hooks, resolves click|tap to click on web, and captures screenshot ONLY on opt-in state', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'stateflow-rec-'));
    try {
      const driver = createMockDriver({ platform: 'web', geometryTier: 'tier2-full-layout' });
      const hookCalls = [];
      const result = await runStateflow(SPEC, driver, {
        strategy: 'smart',
        recordDir: tmpDir,
        hooks: {
          seedCart: (args) => hookCalls.push(args),
        },
      });

      assert.equal(result.ok, true);
      assert.equal(result.stats.coveredStates, 4);
      assert.equal(result.stats.coveredTransitions, 7);
      assert.deepEqual(hookCalls, [{ items: 3 }]);
      // Multi-trigger `click|tap` resolved to `click` on web
      assert.ok(driver.performedVerbs.some((v) => v.verb === 'click' && v.target?.text === 'Actions'));
      // Only ConfirmDelete opted into `capture screenshot` -> exactly 1 screenshot!
      assert.equal(result.screenshotsCaptured, 1);
      assert.equal(driver.screenshots.length, 1);
      assert.match(driver.screenshots[0], /ConfirmDelete\.png$/);

      // Saved SHA-256 recording replays cleanly offline!
      const replayed = replayRecording(tmpDir);
      assert.equal(replayed.ok, true);
      assert.ok(replayed.verifiedBlobs >= 2);
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('resolves click|tap to tap on Tier-1 Android driver and explicitly marks Tier-2 rules as skipped', async () => {
    const driver = createMockDriver({ platform: 'android', geometryTier: 'tier1-bounds' });
    const result = await runStateflow(SPEC, driver, {
      strategy: 'explicit',
      flowName: 'smoke',
      hooks: { seedCart: () => {} },
    });

    assert.equal(result.ok, true);
    assert.equal(result.geometryTier, 'tier1-bounds');
    assert.ok(driver.performedVerbs.some((v) => v.verb === 'tap' && v.target?.text === 'Actions'));
    const skipped = result.runs[0].skippedRules.map((s) => s.rule).sort();
    assert.deepEqual(skipped, ['BROKEN_WORD', 'CONTAINER_CLIP', 'GRID_ROW_CRUSH', 'SECTION_COLLAPSE', 'TEXT_OCCLUDED']);
  });

  it('catches geometry + transition diff failures, captures failure screenshot, and shrinks fuzz reproducer', async () => {
    const driver = createMockDriver({ platform: 'web', bugInState: 'MenuOpen' });
    const result = await runStateflow(SPEC, driver, {
      strategy: 'fuzz',
      steps: 12,
      seed: 7,
      hooks: { seedCart: () => {} },
    });

    assert.equal(result.ok, false);
    assert.ok(result.totalGeometryFindings > 0);
    assert.ok(result.screenshotsCaptured >= 1, 'Failure must trigger automatic screenshot');
    assert.ok(result.shrunkRepro, 'Fuzz failure must produce shrunkRepro');
    assert.equal(result.shrunkRepro.shrunkLength, 1); // Idle -> MenuOpen!

    const human = formatStateflowReport(result);
    assert.match(human, /FAIL/);
    assert.match(human, /minimal repro/);

    const compact = formatStateflowCompact(result);
    const parsed = JSON.parse(compact);
    assert.equal(parsed.ok, false);
    assert.ok(parsed.repro.length === 2);
    assert.ok(compact.length < 1500);
  });

  it('catches semantic see / not see failures even when layout geometry is clean', async () => {
    const driver = createMockDriver({ platform: 'web', bugInState: 'DetailsOpen-missing-text' });
    const result = await runStateflow(SPEC, driver, {
      strategy: 'all-paths',
      assertTimeoutMs: 0,
      hooks: { seedCart: () => {} },
    });

    assert.equal(result.ok, false);
    assert.equal(result.totalGeometryFindings, 0);
    assert.ok(result.totalSemanticFailures >= 1);
  });

  it('examples/appium-adapter.mjs audits Android/iOS Appium sessions and runs .ui specs via createAppiumDriver()', async () => {
    const { auditAppiumScreen, createAppiumDriver } = await import('../../../examples/appium-adapter.mjs');

    // 1. Android UiAutomator2 Appium client (catches HORIZONTAL_OVERFLOW in auditAppiumScreen)
    const androidOverflowXml = `<?xml version="1.0" encoding="UTF-8"?>
<hierarchy rotation="0">
  <node index="0" text="" resource-id="root" class="android.widget.FrameLayout" package="com.example.shop" bounds="[0,0][1080,2400]">
    <node index="0" text="Buy now" resource-id="com.example.shop:id/buy" class="android.widget.Button" clickable="true" bounds="[30,100][1260,240]" />
  </node>
</hierarchy>`;
    const androidClient = {
      capabilities: { platformName: 'Android' },
      async getPageSource() { return androidOverflowXml; },
    };
    const androidAudit = await auditAppiumScreen(androidClient, { density: 3, screenWidthPx: 1080, screenHeightPx: 2400 });
    assert.equal(androidAudit.ok, false);
    assert.ok(androidAudit.findings.some((f) => f.kind === 'HORIZONTAL_OVERFLOW'));

    // 2. iOS XCUITest Appium client running a multi-state .ui spec through createAppiumDriver()
    let screen = 'Catalog';
    const actions = [];
    const iosClient = {
      capabilities: { platformName: 'iOS' },
      async execute(cmd, args) {
        if (cmd === 'mobile: source') {
          return screen === 'Catalog'
            ? {
                type: 'XCUIElementTypeApplication',
                name: 'Shop',
                rect: { x: 0, y: 0, width: 390, height: 844 },
                children: [
                  { type: 'XCUIElementTypeStaticText', name: 'Featured', label: 'Featured', rect: { x: 16, y: 60, width: 200, height: 32 }, isVisible: true },
                  { type: 'XCUIElementTypeButton', name: 'Filter', label: 'Filter', rect: { x: 280, y: 60, width: 90, height: 44 }, isVisible: true },
                ],
              }
            : {
                type: 'XCUIElementTypeApplication',
                name: 'Shop',
                rect: { x: 0, y: 0, width: 390, height: 844 },
                children: [
                  { type: 'XCUIElementTypeSheet', name: 'Filters', label: 'Filters', rect: { x: 16, y: 200, width: 358, height: 300 }, isVisible: true },
                  { type: 'XCUIElementTypeButton', name: 'Apply', label: 'Apply', rect: { x: 40, y: 420, width: 120, height: 44 }, isVisible: true },
                ],
              };
        }
        if (cmd === 'mobile: deepLink') {
          actions.push({ cmd, url: args.url });
          screen = 'Catalog';
        }
      },
      async performActions(seq) {
        actions.push({ cmd: 'performActions', seq });
        screen = screen === 'Catalog' ? 'FilterSheet' : 'Catalog';
      },
      async releaseActions() {},
      async takeScreenshot() { return ''; },
    };

    const iosSpec = `
app Shop @ 390
base "shop://"
always: layout: strict
state Catalog (open "catalog"):
  see "Featured", button "Filter"
  -> click|tap "Filter" => FilterSheet
state FilterSheet:
  see dialog "Filters", button "Apply"
`;
    const driver = createAppiumDriver(iosClient, { platform: 'ios', appId: 'com.example.shop' });
    const runRes = await runStateflow(iosSpec, driver, { strategy: 'smart' });
    assert.equal(runRes.ok, true);
    assert.equal(runRes.platform, 'ios');
    assert.equal(runRes.geometryTier, 'tier1-bounds');
    assert.ok(actions.some((a) => a.cmd === 'performActions'));
    assert.deepEqual(runRes.runs[0].skippedRules.map((s) => s.rule).sort(), ['BROKEN_WORD', 'CONTAINER_CLIP', 'GRID_ROW_CRUSH', 'SECTION_COLLAPSE', 'TEXT_OCCLUDED']);
  });
});
