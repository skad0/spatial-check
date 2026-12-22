import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { audit } from '@spatial-check/core';
import { runStateflow } from '@spatial-check/stateflow';
import { createIosDriver, iosTreeToSpatial } from '../src/index.mjs';

const CLEAN_IDLE_WDA = {
  value: {
    type: 'XCUIElementTypeApplication',
    name: 'ShopApp',
    rect: { x: 0, y: 0, width: 390, height: 844 },
    isVisible: true,
    children: [
      { type: 'XCUIElementTypeStaticText', name: 'title', label: 'Order summary', rect: { x: 16, y: 60, width: 300, height: 32 }, isVisible: true },
      { type: 'XCUIElementTypeButton', name: 'actions_btn', label: 'Actions', rect: { x: 16, y: 112, width: 120, height: 44 }, isVisible: true, isHittable: true, isEnabled: true },
      { type: 'XCUIElementTypeButton', name: 'pay_btn', label: 'Pay now', rect: { x: 16, y: 176, width: 358, height: 48 }, isVisible: true, isHittable: true, isEnabled: true },
    ],
  },
};

const SHEET_OPEN_WDA = {
  value: {
    type: 'XCUIElementTypeApplication',
    name: 'ShopApp',
    rect: { x: 0, y: 0, width: 390, height: 844 },
    isVisible: true,
    children: [
      { type: 'XCUIElementTypeStaticText', name: 'title', label: 'Order summary', rect: { x: 16, y: 60, width: 300, height: 32 }, isVisible: true },
      {
        type: 'XCUIElementTypeSheet',
        name: 'actions_sheet',
        label: 'Actions sheet',
        rect: { x: 16, y: 600, width: 358, height: 210 },
        isVisible: true,
        children: [
          { type: 'XCUIElementTypeButton', name: 'edit_btn', label: 'Edit invoice', rect: { x: 24, y: 620, width: 342, height: 48 }, isVisible: true, isHittable: true, isEnabled: true },
          { type: 'XCUIElementTypeButton', name: 'cancel_btn', label: 'Cancel', rect: { x: 24, y: 680, width: 342, height: 48 }, isVisible: true, isHittable: true, isEnabled: true },
        ],
      },
    ],
  },
};

const TIER2_SWIFT_TREE = {
  type: 'XCUIElementTypeOther',
  name: 'KeyWindow',
  rect: { x: 0, y: 0, width: 390, height: 844 },
  isVisible: true,
  children: [
    // Truncated UILabel from StateflowDebugBridge: bounds width 140pt, intrinsicSize width 260pt, clipsToBounds: true!
    {
      type: 'XCUIElementTypeStaticText',
      name: 'truncated_title',
      label: 'Enterprise Annual Subscription Plan comp-99',
      rect: { x: 16, y: 60, width: 140, height: 24 },
      isVisible: true,
      clipsToBounds: true,
      intrinsicSize: { width: 260, height: 24 },
    },
    // Tiny 18x18pt hit target
    {
      type: 'XCUIElementTypeButton',
      name: 'tiny_info',
      label: 'i',
      rect: { x: 16, y: 120, width: 18, height: 18 },
      isVisible: true,
      isHittable: true,
      isEnabled: true,
    },
    // Popover clipped past right edge of 390pt iPhone screen
    {
      type: 'XCUIElementTypePopover',
      name: 'overflow_popover',
      label: 'Options',
      rect: { x: 280, y: 180, width: 180, height: 120 },
      isVisible: true,
    },
  ],
};

describe('@spatial-check/driver-ios — WDA Mapper, Swift Tier-2 Hook & AppDriver', () => {
  it('maps Tier-2 Swift UIWindow JSON and detects truncated UILabel (CONTAINER_CLIP), POPOVER_CLIP, TARGET_TOO_SMALL & FORBIDDEN_TEXT', () => {
    const { snapshot } = iosTreeToSpatial(TIER2_SWIFT_TREE, { bundleId: 'com.shop.ios' });
    assert.equal(snapshot.viewportWidthPx, 390);
    assert.equal(snapshot.viewportHeightPx, 844);

    const report = audit([snapshot], { minTargetPx: 24, forbiddenText: [/\bcomp-\d+\b/] });
    assert.equal(report.ok, false);
    const kinds = new Set(report.findings.map((f) => f.kind));
    assert.ok(kinds.has('CONTAINER_CLIP'), 'truncated UILabel should trigger CONTAINER_CLIP');
    assert.ok(kinds.has('POPOVER_CLIP'), 'off-screen popover should trigger POPOVER_CLIP');
    assert.ok(kinds.has('TARGET_TOO_SMALL'), '18pt button should trigger TARGET_TOO_SMALL');
    assert.ok(kinds.has('FORBIDDEN_TEXT'), 'leaked comp-99 should trigger FORBIDDEN_TEXT');
  });

  it('runs a multi-state .ui spec through createIosDriver (Tier-1 WDA), resolving click|tap -> /wda/tap & skipping Tier-2 rules', async () => {
    let screen = 'Idle';
    const httpLog = [];
    const simctlLog = [];

    const driver = createIosDriver({
      bundleId: 'com.shop.ios',
      execSimctl: async (args) => {
        simctlLog.push(args);
        if (args[0] === 'openurl') screen = 'Idle';
        return '';
      },
      httpRequest: async (url, req = {}) => {
        httpLog.push({ url, method: req.method || 'GET', body: req.body });
        if (url.endsWith('/session')) return { sessionId: 'sess-1' };
        if (url.includes('/source?format=json')) return screen === 'SheetOpen' ? SHEET_OPEN_WDA : CLEAN_IDLE_WDA;
        if (url.includes('/wda/tap')) {
          if (req.body.y > 100 && req.body.y < 160) screen = 'SheetOpen';
          else if (req.body.y > 670) screen = 'Idle';
          return { value: null };
        }
        return { value: null };
      },
    });

    const spec = `
app IosShop @ 390
always:
  layout: strict
  tap >= 24px

state Idle (open "shop://checkout"):
  see "Order summary", button "Pay now"
  -> click|tap "Actions" => SheetOpen

state SheetOpen:
  see dialog "Actions sheet", button "Edit invoice"
  -> click|tap "Cancel" => Idle
`;

    const result = await runStateflow(spec, driver, { strategy: 'smart' });
    assert.equal(result.ok, true, `Expected iOS smart run to pass: ${JSON.stringify(result.runs, null, 2)}`);
    assert.equal(result.platform, 'ios');
    assert.equal(result.geometryTier, 'tier1-bounds');
    assert.equal(result.stats.coveredStates, 2);
    assert.equal(result.stats.coveredTransitions, 2);
    assert.deepEqual(
      result.runs[0].skippedRules.map((s) => s.rule).sort(),
      ['BROKEN_WORD', 'CONTAINER_CLIP', 'GRID_ROW_CRUSH', 'SECTION_COLLAPSE', 'TEXT_OCCLUDED'],
    );
    assert.ok(simctlLog.some((a) => a[0] === 'openurl' && a[2] === 'shop://checkout'));
    assert.ok(httpLog.some((h) => h.url.includes('/wda/tap') && h.body.x === 76 && h.body.y === 134));
  });

  it('declares CONTAINER_CLIP but no web-only rule with the Swift bridge', () => {
    const { capabilities } = createIosDriver({ swiftHookUrl: 'http://127.0.0.1:8101' });
    assert.equal(capabilities.supportedAuditRules.includes('CONTAINER_CLIP'), true);
    for (const rule of ['BROKEN_WORD', 'GRID_ROW_CRUSH', 'SECTION_COLLAPSE', 'TEXT_OCCLUDED']) assert.equal(capabilities.supportedAuditRules.includes(rule), false, rule);
  });

  // As WebDriverAgent sends it (dictionaryForElement in XCUIApplication+FBHelpers.m): short type names,
  // booleans as strings, no isHittable.
  const wda = (type, label, [x, y, width, height], extra = {}) => ({
    type, rawIdentifier: null, name: label, value: null, label, rect: { x, y, width, height },
    frame: `{{${x}, ${y}}, {${width}, ${height}}}`, isEnabled: '1', isVisible: '1', isAccessible: '1', isFocused: '0', ...extra,
  });
  const app = (...children) => ({ value: { ...wda('Application', 'Shop', [0, 0, 390, 844]), children }, sessionId: 's' });
  const ios = (tree, options = {}) => {
    const sent = [];
    const driver = createIosDriver({
      actionTimeoutMs: 50, sessionId: 's',
      execSimctl: async (args) => { sent.push(args.join(' ')); return ''; },
      httpRequest: async (url, { method, body } = {}) => {
        if (/source|spatial-tree/.test(url)) return typeof tree === 'function' ? tree(sent) : tree;
        sent.push(`${method} ${url.split('/s/').pop()} ${JSON.stringify(body)}`);
        return {};
      },
      ...options,
    });
    return { driver, sent };
  };

  it('reads what WebDriverAgent really sends', () => {
    const { snapshot, semanticNodes } = iosTreeToSpatial(app(
      wda('Button', 'Pay', [16, 60, 10, 10]),
      wda('Button', 'Off', [16, 90, 10, 10], { isEnabled: '0' }),
      wda('StaticText', 'Error', [16, 120, 100, 20], { isVisible: '0' }),
      wda('Other', null, [0, 200, 390, 100], { isVisible: '0', children: [wda('Switch', 'Wi-Fi', [16, 210, 60, 44], { value: '1' })] }),
      wda('Other', null, [0, 0, 0, 0], { children: [wda('TextField', 'Email', [16, 300, 200, 44], { value: 'a@b.co' })] }),
    ));
    assert.deepEqual(semanticNodes.map((n) => [n.role, n.name, n.text]), [
      [null, 'Shop', 'Shop'], ['button', 'Pay', 'Pay'], ['button', 'Off', 'Off'], ['switch', 'Wi-Fi', 'Wi-Fi'], ['textbox', 'Email', 'Email a@b.co'],
    ]);
    assert.deepEqual(audit([snapshot], { minTargetPx: 44 }).findings.map((f) => f.nodeId), ['Pay']);
  });

  it('fails without a UI tree, and does not call a scroll view clipped', async () => {
    const { driver } = ios({}, { swiftHookUrl: 'http://127.0.0.1:8101' });
    await assert.rejects(driver.observeSemantics(), /no UI tree/);
    const scroll = { type: 'XCUIElementTypeScrollView', isScrollable: true, clipsToBounds: true, rect: { x: 0, y: 0, width: 390, height: 800 }, contentSize: { width: 390, height: 3000 } };
    assert.deepEqual(audit([iosTreeToSpatial(scroll).snapshot]).findings, []);
  });

  it('replaces text on fill, presses only real keys, and clicks outside of dialogs', async () => {
    const { driver, sent } = ios(app(wda('TextField', 'Name', [0, 100, 200, 40], { value: 'Anna' }), wda('Alert', 'Sure?', [40, 60, 310, 700])));
    await driver.perform({ verb: 'fill', target: { text: 'Name' }, value: 'Ben' });
    await driver.perform({ verb: 'press', key: 'ArrowDown' });
    await assert.rejects(driver.perform({ verb: 'press', key: 'PageDown' }), /cannot press "PageDown"/);
    await driver.perform({ verb: 'click', target: { kind: 'outside' } });
    assert.deepEqual(sent.map((s) => s.slice(s.indexOf('{'))), [
      '{"x":180,"y":120}', JSON.stringify({ value: ['\b', '\b', '\b', '\b', 'B', 'e', 'n'] }), JSON.stringify({ value: ['\uF701'] }), '{"x":12,"y":422}',
    ]);
  });

  it('scrolls until the target is on screen, and stops the app before a deep link', async () => {
    const { driver, sent } = ios((log) => app(wda('StaticText', 'Footer', [0, 2000 - 900 * log.filter((s) => s.includes('drag')).length, 390, 40])), { bundleId: 'com.shop' });
    await driver.perform({ verb: 'scroll', target: { text: 'Footer' } });
    assert.equal(sent.length, 2);
    await driver.reset('shop://cart');
    assert.deepEqual(sent.slice(2), ['terminate booted com.shop', 'openurl booted shop://cart']);
  });
});
