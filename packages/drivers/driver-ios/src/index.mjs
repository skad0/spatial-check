// iOS AppDriver built on WebDriverAgent (WDA / XCTest) HTTP JSON API
// (`tier1-bounds` by default; upgrades to `tier2-full-layout` when the optional
// `#if DEBUG` Swift UIWindow debug hook endpoint is supplied via `swiftHookUrl`).

import { execFile } from 'node:child_process';
import fs from 'node:fs';
import { promisify } from 'node:util';
import { NATIVE_TIER2_AUDIT_RULES, TIER1_AUDIT_RULES, findSemanticTarget, pointOutside, waitForSemanticTarget } from '@spatial-check/stateflow/driver';
import { iosTreeToSpatial } from './wda-mapper.mjs';

const execFileAsync = promisify(execFile);

/** Start and end of the finger, as shares of the screen. It moves against the direction of scrolling. */
const SCROLL_DRAGS = {
  down: [0.5, 0.75, 0.5, 0.3],
  up: [0.5, 0.3, 0.5, 0.75],
  right: [0.8, 0.5, 0.2, 0.5],
  left: [0.2, 0.5, 0.8, 0.5],
};
const MAX_SCROLLS = 20;
const KEYS = {
  Escape: '\u001b', Enter: '\n', Backspace: '\b', Tab: '\t', Space: ' ',
  ArrowUp: '\uF700', ArrowDown: '\uF701', ArrowLeft: '\uF702', ArrowRight: '\uF703',
};

export function createIosDriver(options = {}) {
  const wdaUrl = (options.wdaUrl || 'http://127.0.0.1:8100').replace(/\/+$/, '');
  const swiftHookUrl = options.swiftHookUrl ? options.swiftHookUrl.replace(/\/+$/, '') : null;
  const udid = options.udid || 'booted';
  const bundleId = options.bundleId || 'com.example.app';

  const httpRequest =
    options.httpRequest ||
    (async (url, { method = 'GET', body } = {}) => {
      const res = await fetch(url, {
        method,
        headers: body ? { 'Content-Type': 'application/json' } : undefined,
        body: body ? JSON.stringify(body) : undefined,
      });
      if (!res.ok) throw new Error(`iOS WDA HTTP ${res.status} on ${method} ${url}`);
      return res.json();
    });

  const runSimctl =
    options.execSimctl ||
    (async (args) => {
      const { stdout } = await execFileAsync('xcrun', ['simctl', ...args], { maxBuffer: 8 * 1024 * 1024 });
      return stdout;
    });

  const actionTimeoutMs = options.actionTimeoutMs ?? 10000;
  let sessionId = options.sessionId || null;

  const geometryTier = swiftHookUrl ? 'tier2-full-layout' : 'tier1-bounds';
  const capabilities = {
    platform: 'ios',
    supportsViewportResize: false,
    supportsHover: false,
    supportsTouchTap: true,
    geometryTier,
    supportedAuditRules: geometryTier === 'tier2-full-layout' ? [...NATIVE_TIER2_AUDIT_RULES] : [...TIER1_AUDIT_RULES],
  };

  async function ensureSession() {
    if (sessionId) return sessionId;
    const res = await httpRequest(`${wdaUrl}/session`, {
      method: 'POST',
      body: { capabilities: { alwaysMatch: { bundleId } } },
    });
    sessionId = res.sessionId || res.value?.sessionId || 'default';
    return sessionId;
  }

  async function fetchTree() {
    const url = swiftHookUrl ? `${swiftHookUrl}/spatial-tree` : `${wdaUrl}/session/${await ensureSession()}/source?format=json`;
    const data = await httpRequest(url);
    // An empty screen would satisfy every `not see`.
    const root = data?.value || data;
    if (!root?.rect && !root?.frame) throw new Error('no UI tree: the app is not running or has no window');
    return iosTreeToSpatial(data, { bundleId, screenWidthPt: options.screenWidthPt, screenHeightPt: options.screenHeightPt });
  }

  const waitForTarget = (target) => waitForSemanticTarget(async () => (await fetchTree()).semanticNodes, target, actionTimeoutMs);

  async function typeKeys(text) {
    const sid = await ensureSession();
    await httpRequest(`${wdaUrl}/session/${sid}/wda/keys`, { method: 'POST', body: { value: [...text] } });
  }

  async function drag(fromX, fromY, toX, toY, duration) {
    const sid = await ensureSession();
    const [x1, y1, x2, y2] = [fromX, fromY, toX, toY].map(Math.round);
    await httpRequest(`${wdaUrl}/session/${sid}/wda/dragfromtoforduration`, { method: 'POST', body: { fromX: x1, fromY: y1, toX: x2, toY: y2, duration } });
  }

  async function scroll(direction, { snapshot: { viewportWidthPx: w, viewportHeightPx: h } }) {
    const [x1, y1, x2, y2] = SCROLL_DRAGS[direction];
    await drag(x1 * w, y1 * h, x2 * w, y2 * h, 0.25);
  }

  /** Scroll down to the end, then up to the start, until the target is on screen. */
  async function scrollTo(target) {
    for (const direction of ['down', 'up']) {
      let seen = null;
      for (let i = 0; i < MAX_SCROLLS; i++) {
        const tree = await fetchTree();
        const { viewportHeightPx: h, nodes } = tree.snapshot;
        // The tree also holds what is scrolled out of view.
        const node = findSemanticTarget(tree.semanticNodes, target);
        if (node && node.rectPt.y >= 0 && node.rectPt.y + node.rectPt.h <= h) return;
        const current = JSON.stringify(nodes);
        if (current === seen) break;
        seen = current;
        await scroll(direction, tree);
      }
    }
    throw new Error(`could not scroll to ${JSON.stringify(target)}`);
  }

  async function tapPoint(x, y) {
    const sid = await ensureSession();
    await httpRequest(`${wdaUrl}/session/${sid}/wda/tap`, { method: 'POST', body: { x: Math.round(x), y: Math.round(y) } });
  }

  return {
    capabilities,

    async start() {
      if (!swiftHookUrl) await ensureSession();
    },

    async stop() {
      if (sessionId && !options.sessionId) {
        await httpRequest(`${wdaUrl}/session/${sessionId}`, { method: 'DELETE' }).catch(() => {});
        sessionId = null;
      }
    },

    async reset(deepLink) {
      if (deepLink) {
        // Opening a link in a running app would keep the menus and data of the previous run.
        if (options.bundleId) await runSimctl(['terminate', udid, bundleId]).catch(() => {});
        await runSimctl(['openurl', udid, deepLink]);
      } else {
        await runSimctl(['terminate', udid, bundleId]).catch(() => {});
        await runSimctl(['launch', udid, bundleId]);
      }
    },

    async perform(step) {
      const verb = step.verb || (step.verbs && step.verbs[0]) || 'tap';

      if (verb === 'open') {
        await runSimctl(['openurl', udid, step.url]);
        return;
      }

      if (verb === 'wait') {
        if (typeof step.durationMs === 'number') {
          await new Promise((r) => setTimeout(r, step.durationMs));
        } else if (step.target) {
          await waitForTarget(step.target);
        }
        return;
      }

      if (verb === 'press') {
        const key = KEYS[step.key] || String(step.key || '');
        if ([...key].length !== 1) throw new Error(`IosDriver cannot press "${step.key}"`);
        await typeKeys(key);
        return;
      }

      if (step.target && step.target.kind === 'outside') {
        const { x, y } = pointOutside((await fetchTree()).snapshot);
        await tapPoint(x, y);
        return;
      }

      if (verb === 'scroll') {
        if (step.target) await scrollTo(step.target);
        else await scroll(step.direction || 'down', await fetchTree());
        return;
      }

      let targetNode;
      if (verb === 'swipe' && !step.target) {
        const { snapshot } = await fetchTree();
        targetNode = { rectPt: { x: 0, y: 0, w: snapshot.viewportWidthPx, h: snapshot.viewportHeightPx } };
      } else {
        targetNode = await waitForTarget(step.target);
      }
      const r = targetNode.rectPt;
      const cx = r.x + r.w / 2;
      const cy = r.y + r.h / 2;

      if (verb === 'tap' || verb === 'click') {
        await tapPoint(cx, cy);
      } else if (verb === 'double-click') {
        const sid = await ensureSession();
        await httpRequest(`${wdaUrl}/session/${sid}/wda/doubleTap`, { method: 'POST', body: { x: Math.round(cx), y: Math.round(cy) } });
      } else if (verb === 'fill') {
        // `fill` replaces what is there, as on the web. A tap past the text puts the cursor at its end.
        const current = targetNode.value || '';
        await tapPoint(current ? r.x + r.w * 0.9 : cx, cy);
        const typed = '\b'.repeat([...current].length) + String(step.value ?? '');
        if (typed) await typeKeys(typed);
      } else if (verb === 'swipe') {
        const dx = step.direction === 'left' ? -r.w * 0.4 : step.direction === 'right' ? r.w * 0.4 : 0;
        const dy = step.direction === 'up' ? -r.h * 0.4 : step.direction === 'down' ? r.h * 0.4 : 0;
        await drag(cx, cy, cx + dx, cy + dy, 0.2);
      } else {
        throw new Error(`Unsupported IosDriver verb "${verb}"`);
      }
    },

    async observeSemantics() {
      const { semanticNodes } = await fetchTree();
      return semanticNodes;
    },

    async observeGeometry() {
      const { snapshot } = await fetchTree();
      return [snapshot];
    },

    async screenshot(outPath) {
      const res = await httpRequest(`${wdaUrl}/screenshot`);
      const b64 = res.value || '';
      fs.writeFileSync(outPath, Buffer.from(b64, 'base64'));
      return outPath;
    },
  };
}

export { iosTreeToSpatial } from './wda-mapper.mjs';
