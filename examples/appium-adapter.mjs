// Zero-dependency Appium 2 / WebdriverIO adapter for @spatial-check/core & @spatial-check/stateflow.
// Works with existing Appium sessions (UiAutomator2 on Android & XCUITest on iOS) without
// replacing your test runner — either for one-line layout audits (`auditAppiumScreen`)
// or full declarative `.ui` state-machine runs (`createAppiumDriver` + `runStateflow`).
//
// Example (WebdriverIO + Appium 2):
//   import { remote } from 'webdriverio';
//   import { parseStateflowFile, runStateflow } from '@spatial-check/stateflow';
//   import { auditAppiumScreen, createAppiumDriver } from './examples/appium-adapter.mjs';
//
//   const client = await remote({
//     hostname: '127.0.0.1',
//     port: 4723,
//     capabilities: {
//       platformName: 'Android',
//       'appium:automationName': 'UiAutomator2',
//       'appium:appPackage': 'com.example.shop',
//       'appium:appActivity': '.MainActivity',
//     },
//   });
//
//   // Option A: Direct geometry audit inside any existing Appium test
//   const report = await auditAppiumScreen(client, { platform: 'android', density: 3, minTargetPx: 24 });
//   if (!report.ok) throw new Error(JSON.stringify(report.findings, null, 2));
//
//   // Option B: Run a declarative `.ui` Stateflow spec over the same Appium session
//   const driver = createAppiumDriver(client, { platform: 'android', appId: 'com.example.shop', density: 3 });
//   const result = await runStateflow(parseStateflowFile('examples/specs/mobile-shop.ui'), driver);

import fs from 'node:fs';
import { audit } from '@spatial-check/core';
import { androidXmlToSpatial } from '@spatial-check/driver-android';
import { iosTreeToSpatial } from '@spatial-check/driver-ios';
import { TIER1_AUDIT_RULES } from '@spatial-check/stateflow/driver';

function norm(s) {
  return String(s ?? '').replace(/\s+/g, ' ').trim().toLowerCase();
}

function detectPlatform(client, explicitPlatform) {
  if (explicitPlatform) return String(explicitPlatform).toLowerCase() === 'ios' ? 'ios' : 'android';
  const raw = client?.capabilities?.platformName || client?.requestedCapabilities?.platformName || 'android';
  return String(raw).toLowerCase() === 'ios' ? 'ios' : 'android';
}

function findTargetNode(semanticNodes, target) {
  if (!target) return null;
  if (target.role && target.name) {
    const wantRole = norm(target.role);
    const wantName = norm(target.name);
    return (
      semanticNodes.find(
        (n) => norm(n.role) === wantRole && (norm(n.name).includes(wantName) || norm(n.text).includes(wantName)),
      ) || null
    );
  }
  const needle = norm(target.text || target.raw || '');
  if (!needle) return null;
  return (
    semanticNodes.find((n) => norm(n.name) === needle || norm(n.text) === needle) ||
    semanticNodes.find((n) => norm(n.name).includes(needle) || norm(n.text).includes(needle)) ||
    null
  );
}

/**
 * Capture the active Appium screen hierarchy and convert it into a canonical SpatialSnapshot.
 * - Android (UiAutomator2): reads `client.getPageSource()` XML -> `androidXmlToSpatial()`.
 * - iOS (XCUITest / WDA): reads `client.execute('mobile: source', { format: 'json' })` -> `iosTreeToSpatial()`.
 */
export async function captureAppiumSnapshot(client, options = {}) {
  const platform = detectPlatform(client, options.platform);

  if (platform === 'ios') {
    const raw = await client.execute('mobile: source', { format: 'json' });
    const tree = typeof raw === 'string' ? JSON.parse(raw) : raw;
    return iosTreeToSpatial(tree, {
      bundleId: options.appId || options.bundleId,
      screenWidthPt: options.screenWidthPt,
      screenHeightPt: options.screenHeightPt,
    });
  }

  const xml = await client.getPageSource();
  let screenWidthPx = options.screenWidthPx;
  let screenHeightPx = options.screenHeightPx;
  if ((!screenWidthPx || !screenHeightPx) && typeof client.getWindowRect === 'function') {
    try {
      const win = await client.getWindowRect();
      screenWidthPx = screenWidthPx || win.width;
      screenHeightPx = screenHeightPx || win.height;
    } catch {
      // fall back to mapper defaults
    }
  }
  return androidXmlToSpatial(xml, {
    density: options.density ?? 3,
    screenWidthPx: screenWidthPx || 1080,
    screenHeightPx: screenHeightPx || 2400,
    packageName: options.appId || options.packageName,
  });
}

/**
 * One-line spatial-check layout audit for any active Appium / WebdriverIO session.
 */
export async function auditAppiumScreen(client, options = {}) {
  const { snapshot } = await captureAppiumSnapshot(client, options);
  const { platform: _p, density: _d, screenWidthPx: _w, screenHeightPx: _h, screenWidthPt: _wp, screenHeightPt: _hp, appId: _a, ...auditOpts } = options;
  return audit([snapshot], {
    rules: [...TIER1_AUDIT_RULES],
    ...auditOpts,
  });
}

async function w3cTap(client, x, y) {
  await client.performActions([
    {
      type: 'pointer',
      id: 'finger1',
      parameters: { pointerType: 'touch' },
      actions: [
        { type: 'pointerMove', duration: 0, x: Math.round(x), y: Math.round(y) },
        { type: 'pointerDown', button: 0 },
        { type: 'pause', duration: 50 },
        { type: 'pointerUp', button: 0 },
      ],
    },
  ]);
  if (typeof client.releaseActions === 'function') {
    await client.releaseActions().catch(() => {});
  }
}

async function w3cSwipe(client, x1, y1, x2, y2, durationMs = 250) {
  await client.performActions([
    {
      type: 'pointer',
      id: 'finger1',
      parameters: { pointerType: 'touch' },
      actions: [
        { type: 'pointerMove', duration: 0, x: Math.round(x1), y: Math.round(y1) },
        { type: 'pointerDown', button: 0 },
        { type: 'pointerMove', duration: durationMs, x: Math.round(x2), y: Math.round(y2) },
        { type: 'pointerUp', button: 0 },
      ],
    },
  ]);
  if (typeof client.releaseActions === 'function') {
    await client.releaseActions().catch(() => {});
  }
}

function centerForPlatform(node, platform) {
  if (platform === 'ios') {
    const r = node.rectPt || { x: 0, y: 0, w: 0, h: 0 };
    return { x: r.x + r.w / 2, y: r.y + r.h / 2, w: r.w, h: r.h };
  }
  const b = node.rawBoundsPx || { x1: 0, y1: 0, x2: 0, y2: 0 };
  return { x: (b.x1 + b.x2) / 2, y: (b.y1 + b.y2) / 2, w: b.x2 - b.x1, h: b.y2 - b.y1 };
}

/**
 * Wrap any Appium 2 / WebdriverIO client as a Stateflow `AppDriver` (tier1-bounds).
 * Works across both Android (UiAutomator2) and iOS (XCUITest).
 */
export function createAppiumDriver(client, options = {}) {
  const platform = detectPlatform(client, options.platform);
  const appId = options.appId || options.packageName || options.bundleId || null;

  const capabilities = {
    platform,
    supportsViewportResize: false,
    supportsHover: false,
    supportsTouchTap: true,
    geometryTier: 'tier1-bounds',
    supportedAuditRules: [...TIER1_AUDIT_RULES],
  };

  return {
    capabilities,

    async start() {},

    async stop() {
      if (options.closeOnStop && typeof client.deleteSession === 'function') {
        await client.deleteSession().catch(() => {});
      }
    },

    async reset(deepLink) {
      if (deepLink) {
        if (platform === 'android') {
          await client.execute('mobile: deepLink', { url: deepLink, package: appId });
        } else {
          await client.execute('mobile: deepLink', { url: deepLink, bundleId: appId });
        }
        return;
      }
      if (appId && typeof client.terminateApp === 'function' && typeof client.activateApp === 'function') {
        await client.terminateApp(appId).catch(() => {});
        await client.activateApp(appId);
      }
    },

    async perform(step) {
      const verb = step.verb || (step.verbs && step.verbs[0]) || 'tap';

      if (verb === 'open') {
        if (platform === 'android') {
          await client.execute('mobile: deepLink', { url: step.url, package: appId });
        } else {
          await client.execute('mobile: deepLink', { url: step.url, bundleId: appId });
        }
        return;
      }

      if (verb === 'wait') {
        if (typeof step.durationMs === 'number') {
          await new Promise((r) => setTimeout(r, step.durationMs));
        } else if (step.target) {
          const deadline = Date.now() + 10000;
          while (Date.now() < deadline) {
            const { semanticNodes } = await captureAppiumSnapshot(client, { ...options, platform });
            if (findTargetNode(semanticNodes, step.target)) return;
            await new Promise((r) => setTimeout(r, 150));
          }
          throw new Error(`AppiumDriver timeout waiting for ${JSON.stringify(step.target)}`);
        }
        return;
      }

      if (verb === 'press') {
        if (platform === 'android' && typeof client.pressKeyCode === 'function') {
          const code = step.key === 'Escape' || step.key === 'Back' ? 4 : step.key === 'Enter' ? 66 : 62;
          await client.pressKeyCode(code);
        } else if (typeof client.keys === 'function') {
          const keyMap = { Escape: '\uE00C', Enter: '\uE007', Backspace: '\uE003', Tab: '\uE004' };
          await client.keys([keyMap[step.key] || String(step.key || '')]);
        }
        return;
      }

      if (step.target && step.target.kind === 'outside') {
        await w3cTap(client, 4, 4);
        return;
      }

      if (verb === 'scroll') {
        const w = platform === 'ios' ? (options.screenWidthPt || 390) : (options.screenWidthPx || 1080);
        const h = platform === 'ios' ? (options.screenHeightPt || 844) : (options.screenHeightPx || 2400);
        const cx = w / 2;
        const y1 = step.direction === 'up' ? h * 0.3 : h * 0.75;
        const y2 = step.direction === 'up' ? h * 0.75 : h * 0.3;
        await w3cSwipe(client, cx, y1, cx, y2, 250);
        return;
      }

      const { semanticNodes } = await captureAppiumSnapshot(client, { ...options, platform });
      const node = findTargetNode(semanticNodes, step.target);
      if (!node) {
        throw new Error(`AppiumDriver could not find visible target ${JSON.stringify(step.target)}`);
      }
      const { x, y, w, h } = centerForPlatform(node, platform);

      if (verb === 'tap' || verb === 'click') {
        await w3cTap(client, x, y);
      } else if (verb === 'double-click') {
        await w3cTap(client, x, y);
        await w3cTap(client, x, y);
      } else if (verb === 'fill') {
        await w3cTap(client, x, y);
        if (typeof client.keys === 'function') {
          await client.keys(String(step.value ?? '').split(''));
        }
      } else if (verb === 'swipe') {
        const dx = step.direction === 'left' ? -w * 0.4 : step.direction === 'right' ? w * 0.4 : 0;
        const dy = step.direction === 'up' ? -h * 0.4 : step.direction === 'down' ? h * 0.4 : 0;
        await w3cSwipe(client, x, y, x + dx, y + dy, 220);
      } else {
        throw new Error(`Unsupported AppiumDriver verb "${verb}"`);
      }
    },

    async observeSemantics() {
      const { semanticNodes } = await captureAppiumSnapshot(client, { ...options, platform });
      return semanticNodes;
    },

    async observeGeometry() {
      const { snapshot } = await captureAppiumSnapshot(client, { ...options, platform });
      return [snapshot];
    },

    async screenshot(outPath) {
      const b64 = await client.takeScreenshot();
      fs.writeFileSync(outPath, Buffer.from(b64 || '', 'base64'));
      return outPath;
    },
  };
}
