import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { audit, diff } from '@spatial-check/core';
import { runStateflow } from '@spatial-check/stateflow';
import { createDesktopDriver, macosAxToSpatial, windowsUiaToSpatial } from '../src/index.mjs';

const MACOS_WINDOW_CLEAN = {
  AXRole: 'AXWindow',
  AXIdentifier: 'main-win',
  AXTitle: 'Notes',
  AXPosition: { x: 100, y: 80 },
  AXSize: { width: 900, height: 600 },
  AXChildren: [
    {
      AXRole: 'AXToolbar',
      AXIdentifier: 'toolbar',
      AXPosition: { x: 100, y: 80 },
      AXSize: { width: 900, height: 48 },
      AXChildren: [
        { AXRole: 'AXButton', AXIdentifier: 'btn-new', AXTitle: 'New Note', AXPosition: { x: 120, y: 88 }, AXSize: { width: 100, height: 32 } },
        { AXRole: 'AXButton', AXIdentifier: 'btn-share', AXTitle: 'Share', AXPosition: { x: 236, y: 88 }, AXSize: { width: 80, height: 32 } },
      ],
    },
    { AXRole: 'AXStaticText', AXIdentifier: 'doc-title', AXTitle: 'Project Roadmap', AXPosition: { x: 120, y: 150 }, AXSize: { width: 400, height: 32 } },
  ],
};

const MACOS_WINDOW_DRIFTED = {
  ...MACOS_WINDOW_CLEAN,
  AXChildren: [
    {
      ...MACOS_WINDOW_CLEAN.AXChildren[0],
      AXChildren: [
        MACOS_WINDOW_CLEAN.AXChildren[0].AXChildren[0],
        // Share button shifted down by 14px -> ALIGNMENT_DRIFT!
        { AXRole: 'AXButton', AXIdentifier: 'btn-share', AXTitle: 'Share', AXPosition: { x: 236, y: 102 }, AXSize: { width: 80, height: 32 } },
      ],
    },
    MACOS_WINDOW_CLEAN.AXChildren[1],
  ],
};

const WINDOWS_UIA_BUGGY = {
  ControlType: 'ControlType.Window',
  AutomationId: 'MainWindow',
  Name: 'Billing App',
  BoundingRectangle: { left: 50, top: 50, right: 850, bottom: 650 }, // 800x600 window
  Children: [
    // Overflows 800px window right edge (right = 920 -> relative right = 870 > 800!)
    {
      ControlType: 'ControlType.Button',
      AutomationId: 'WideSubmit',
      Name: 'Submit Invoice',
      BoundingRectangle: { left: 700, top: 100, right: 920, bottom: 140 },
      IsEnabled: true,
    },
    // Undersized 16x16 button
    {
      ControlType: 'ControlType.Button',
      AutomationId: 'TinyHelp',
      Name: '?',
      BoundingRectangle: { left: 70, top: 100, right: 86, bottom: 116 },
      IsEnabled: true,
    },
  ],
};

describe('@spatial-check/driver-desktop — macOS AXUIElement & Windows UIA Adapters', () => {
  it('maps macOS AXUIElement trees to window-relative coordinates and detects alignment drift in diff()', () => {
    const before = macosAxToSpatial(MACOS_WINDOW_CLEAN, { appName: 'Notes' });
    const after = macosAxToSpatial(MACOS_WINDOW_DRIFTED, { appName: 'Notes' });

    assert.equal(before.snapshot.viewportWidthPx, 900);
    assert.equal(audit([before.snapshot]).ok, true);

    const d = diff([before.snapshot], [after.snapshot]);
    assert.equal(d.ok, false);
    assert.ok(d.findings.some((f) => f.kind === 'ALIGNMENT_DRIFT'));
  });

  it('maps Windows UIA BoundingRectangle trees and catches HORIZONTAL_OVERFLOW & TARGET_TOO_SMALL', () => {
    const { snapshot } = windowsUiaToSpatial(WINDOWS_UIA_BUGGY, { appName: 'Billing' });
    assert.equal(snapshot.viewportWidthPx, 800);

    const report = audit([snapshot], { minTargetPx: 24 });
    assert.equal(report.ok, false);
    const kinds = new Set(report.findings.map((f) => f.kind));
    assert.ok(kinds.has('HORIZONTAL_OVERFLOW'));
    assert.ok(kinds.has('TARGET_TOO_SMALL'));
  });

  it('runs a .ui spec end-to-end via createDesktopDriver (macOS Tier-1)', async () => {
    let menuOpen = false;
    const ops = [];

    const driver = createDesktopDriver({
      platform: 'macos',
      appName: 'Notes',
      execBridge: async (cmd) => {
        ops.push(cmd);
        if (cmd.op === 'reset') menuOpen = false;
        if (cmd.op === 'press' && cmd.id === 'btn-share') menuOpen = true;
        if (cmd.op === 'key' && cmd.key === 'Escape') menuOpen = false;
        if (cmd.op === 'dump') {
          if (!menuOpen) return MACOS_WINDOW_CLEAN;
          return {
            ...MACOS_WINDOW_CLEAN,
            AXChildren: [
              ...MACOS_WINDOW_CLEAN.AXChildren,
              {
                AXRole: 'AXMenu',
                AXIdentifier: 'share-menu',
                AXPosition: { x: 236, y: 124 },
                AXSize: { width: 160, height: 80 },
                AXChildren: [
                  { AXRole: 'AXMenuItem', AXIdentifier: 'mi-copy', AXTitle: 'Copy Link', AXPosition: { x: 240, y: 128 }, AXSize: { width: 152, height: 32 } },
                ],
              },
            ],
          };
        }
        return {};
      },
    });

    const spec = `
app Notes @ 900
always:
  layout: strict
  tap >= 24px

state Idle:
  see "Project Roadmap", button "Share"
  -> click|tap "Share" => ShareOpen

state ShareOpen:
  see menu ["Copy Link"]
  -> press Escape => Idle
`;

    const result = await runStateflow(spec, driver, { strategy: 'smart' });
    assert.equal(result.ok, true);
    assert.equal(result.platform, 'macos');
    assert.equal(result.geometryTier, 'tier1-bounds');
    assert.equal(result.stats.coveredStates, 2);
    assert.equal(result.stats.coveredTransitions, 2);
    assert.ok(ops.some((o) => o.op === 'press' && o.id === 'btn-share'));
  });

  it('supports wait and names the supported verbs when one is not available', async () => {
    let dumps = 0;
    const driver = createDesktopDriver({
      platform: 'macos',
      actionTimeoutMs: 200,
      execBridge: async (cmd) => (cmd.op === 'dump' && ++dumps > 1 ? MACOS_WINDOW_CLEAN : {}),
    });
    await driver.perform({ verb: 'wait', durationMs: 1 });
    await driver.perform({ verb: 'wait', target: { role: 'button', name: 'Share' } });
    assert.equal(dumps, 2, 'polls until the target appears');
    await assert.rejects(driver.perform({ verb: 'wait', target: { text: 'Never' } }), /timeout waiting for/);
    await assert.rejects(driver.perform({ verb: 'scroll', direction: 'down' }), /does not support "scroll" \(supported: open, press, wait, click, tap, fill, hover\)/);
  });

  it('hides identifiers from see, keeps controls in empty groups and shows the value of a field', () => {
    const size = (width, height) => ({ AXPosition: { x: 100, y: 80 }, AXSize: { width, height } });
    const { semanticNodes } = macosAxToSpatial({ AXRole: 'AXWindow', ...size(900, 600), AXChildren: [
      { AXRole: 'AXImage', AXIdentifier: 'error-icon', ...size(20, 20) },
      { AXRole: 'AXGroup', ...size(0, 0), AXChildren: [{ AXRole: 'AXButton', AXTitle: 'Pay', ...size(50, 20) }] },
      { AXRole: 'AXTextField', AXTitle: 'Email', AXValue: 'a@b.co', ...size(90, 20) },
    ] });
    assert.deepEqual(semanticNodes.map((n) => [n.name, n.text]), [['', ''], ['Pay', 'Pay'], ['Email', 'Email a@b.co']]);
    const at = (right, bottom) => ({ BoundingRectangle: { left: 0, top: 0, right, bottom } });
    const windows = windowsUiaToSpatial({ ControlType: 'Window', ...at(800, 600), Children: [{ ControlType: 'Pane', AutomationId: 'error', ...at(0, 0), Children: [{ ControlType: 'Button', Name: 'Pay', ...at(50, 20) }] }] });
    assert.deepEqual(windows.semanticNodes.map((n) => n.name), ['Pay']);
  });

  it('clicks outside in screen coordinates, away from the system menu and the open menu', async () => {
    const clicks = [];
    const menu = { AXRole: 'AXMenu', AXPosition: { x: 100, y: 80 }, AXSize: { width: 600, height: 600 } };
    const driver = createDesktopDriver({
      platform: 'macos',
      execBridge: async (cmd) => { if (cmd.op === 'clickPoint') clicks.push([cmd.x, cmd.y]); return cmd.op === 'dump' ? { ...MACOS_WINDOW_CLEAN, AXChildren: [menu] } : {}; },
    });
    await driver.perform({ verb: 'click', target: { kind: 'outside' } });
    assert.deepEqual(clicks, [[100 + 873, 80 + 300]]);
  });
});
