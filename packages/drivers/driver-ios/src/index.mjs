// iOS AppDriver built on WebDriverAgent (WDA / XCTest) HTTP JSON API
// (`tier1-bounds` by default; upgrades to `tier2-full-layout` when the optional
// `#if DEBUG` Swift UIWindow debug hook endpoint is supplied via `swiftHookUrl`).

import { execFile } from 'node:child_process';
import fs from 'node:fs';
import { promisify } from 'node:util';
import { NATIVE_TIER2_AUDIT_RULES, TIER1_AUDIT_RULES } from '@spatial-check/stateflow/driver';
import { iosTreeToSpatial } from './wda-mapper.mjs';

const execFileAsync = promisify(execFile);

function norm(s) {
  return String(s ?? '').replace(/\s+/g, ' ').trim().toLowerCase();
}

function findTargetNode(semanticNodes, target) {
  if (!target) return null;
  if (target.role && target.name) {
    const wantRole = norm(target.role);
    const wantName = norm(target.name);
    return (
      semanticNodes.find((n) => norm(n.role) === wantRole && (norm(n.name).includes(wantName) || norm(n.text).includes(wantName))) ||
      null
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
    if (swiftHookUrl) {
      const data = await httpRequest(`${swiftHookUrl}/spatial-tree`);
      return iosTreeToSpatial(data, { bundleId, screenWidthPt: options.screenWidthPt, screenHeightPt: options.screenHeightPt });
    }
    const sid = await ensureSession();
    const data = await httpRequest(`${wdaUrl}/session/${sid}/source?format=json`);
    return iosTreeToSpatial(data, { bundleId, screenWidthPt: options.screenWidthPt, screenHeightPt: options.screenHeightPt });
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
      if (sessionId && !options.sessionId && !swiftHookUrl) {
        await httpRequest(`${wdaUrl}/session/${sessionId}`, { method: 'DELETE' }).catch(() => {});
        sessionId = null;
      }
    },

    async reset(deepLink) {
      if (deepLink) {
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
          const deadline = Date.now() + 10000;
          while (Date.now() < deadline) {
            const { semanticNodes } = await fetchTree();
            if (findTargetNode(semanticNodes, step.target)) return;
            await new Promise((r) => setTimeout(r, 150));
          }
          throw new Error(`IosDriver timeout waiting for ${JSON.stringify(step.target)}`);
        }
        return;
      }

      if (verb === 'press') {
        const sid = await ensureSession();
        const keyMap = { Escape: '\u001b', Enter: '\n', Backspace: '\b', Tab: '\t' };
        const char = keyMap[step.key] || String(step.key || '');
        await httpRequest(`${wdaUrl}/session/${sid}/wda/keys`, { method: 'POST', body: { value: [...char] } });
        return;
      }

      if (step.target && step.target.kind === 'outside') {
        await tapPoint(4, 4);
        return;
      }

      if (verb === 'scroll') {
        const sid = await ensureSession();
        await httpRequest(`${wdaUrl}/session/${sid}/wda/dragfromtoforduration`, {
          method: 'POST',
          body: {
            fromX: 195,
            fromY: step.direction === 'up' ? 220 : 620,
            toX: 195,
            toY: step.direction === 'up' ? 620 : 220,
            duration: 0.25,
          },
        });
        return;
      }

      const { semanticNodes } = await fetchTree();
      const targetNode = findTargetNode(semanticNodes, step.target);
      if (!targetNode) {
        throw new Error(`IosDriver could not find visible target ${JSON.stringify(step.target)}`);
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
        await tapPoint(cx, cy);
        const sid = await ensureSession();
        await httpRequest(`${wdaUrl}/session/${sid}/wda/keys`, { method: 'POST', body: { value: [...String(step.value ?? '')] } });
      } else if (verb === 'swipe') {
        const sid = await ensureSession();
        const dx = step.direction === 'left' ? -r.w * 0.4 : step.direction === 'right' ? r.w * 0.4 : 0;
        const dy = step.direction === 'up' ? -r.h * 0.4 : step.direction === 'down' ? r.h * 0.4 : 0;
        await httpRequest(`${wdaUrl}/session/${sid}/wda/dragfromtoforduration`, {
          method: 'POST',
          body: { fromX: Math.round(cx), fromY: Math.round(cy), toX: Math.round(cx + dx), toY: Math.round(cy + dy), duration: 0.2 },
        });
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
