// Native Desktop AppDriver (macOS AXUIElement & Windows UIA, tier1-bounds).
// Communicates with a thin platform accessibility bridge via JSON request/response.

import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { TIER1_AUDIT_RULES } from '@spatial-check/stateflow/driver';
import { macosAxToSpatial, windowsUiaToSpatial } from './ax-mapper.mjs';

const execFileAsync = promisify(execFile);

/** Verbs the bridge protocol can perform on an element. */
const TARGET_VERBS = new Set(['click', 'tap', 'fill', 'hover']);

function norm(s) {
  return String(s ?? '').replace(/\s+/g, ' ').trim().toLowerCase();
}

function findTarget(semanticNodes, target) {
  if (!target) return null;
  if (target.role && target.name) {
    return (
      semanticNodes.find((n) => norm(n.role) === norm(target.role) && (norm(n.name).includes(norm(target.name)) || norm(n.text).includes(norm(target.name)))) ||
      null
    );
  }
  const needle = norm(target.text || target.raw || '');
  return (
    semanticNodes.find((n) => norm(n.name) === needle || norm(n.text) === needle) ||
    semanticNodes.find((n) => norm(n.name).includes(needle) || norm(n.text).includes(needle)) ||
    null
  );
}

export function createDesktopDriver(options = {}) {
  const platform = options.platform || (process.platform === 'win32' ? 'windows' : 'macos');
  const appName = options.appName || 'DesktopApp';
  const bridgeBin = options.bridgeBin || null;

  const execBridge =
    options.execBridge ||
    (async (command) => {
      if (!bridgeBin) {
        throw new Error(`DesktopDriver (${platform}) requires bridgeBin or execBridge adapter`);
      }
      const { stdout } = await execFileAsync(bridgeBin, [JSON.stringify(command)], { maxBuffer: 16 * 1024 * 1024 });
      return stdout ? JSON.parse(stdout) : {};
    });

  const mapper = platform === 'windows' ? windowsUiaToSpatial : macosAxToSpatial;

  const capabilities = {
    platform,
    supportsViewportResize: true,
    supportsHover: true,
    supportsTouchTap: false,
    geometryTier: 'tier1-bounds',
    supportedAuditRules: [...TIER1_AUDIT_RULES],
  };

  async function waitForTarget(target) {
    const deadline = Date.now() + (options.actionTimeoutMs ?? 10000);
    for (;;) {
      const { semanticNodes } = await dumpTree();
      if (findTarget(semanticNodes, target)) return;
      if (Date.now() >= deadline) throw new Error(`DesktopDriver timeout waiting for ${JSON.stringify(target)}`);
      await new Promise((r) => setTimeout(r, 150));
    }
  }

  async function dumpTree(width) {
    const rawTree = await execBridge({ op: 'dump', appName, ...(width ? { width } : {}) });
    return mapper(rawTree, { appName, viewportWidthPx: width });
  }

  return {
    capabilities,

    async start() {
      await execBridge({ op: 'attach', appName });
    },

    async setViewport(width) {
      await execBridge({ op: 'resize', appName, width, height: options.height || 800 });
    },

    async stop() {
      await execBridge({ op: 'detach', appName }).catch(() => {});
    },

    async reset(target) {
      await execBridge({ op: 'reset', appName, ...(target ? { target } : {}) });
    },

    async perform(step) {
      const verb = step.verb || (step.verbs && step.verbs[0]) || 'click';
      if (verb === 'open') {
        await execBridge({ op: 'open', appName, url: step.url });
        return;
      }
      if (verb === 'wait') {
        if (typeof step.durationMs === 'number') await new Promise((r) => setTimeout(r, step.durationMs));
        else await waitForTarget(step.target);
        return;
      }
      if (verb === 'press') {
        await execBridge({ op: 'key', appName, key: step.key });
        return;
      }
      if (step.target && step.target.kind === 'outside') {
        await execBridge({ op: 'clickPoint', appName, x: 4, y: 4 });
        return;
      }
      if (!TARGET_VERBS.has(verb)) {
        throw new Error(`DesktopDriver does not support "${verb}" (supported: open, press, wait, ${[...TARGET_VERBS].join(', ')})`);
      }
      const { semanticNodes } = await dumpTree();
      const hit = findTarget(semanticNodes, step.target);
      if (!hit) throw new Error(`DesktopDriver could not find element ${JSON.stringify(step.target)}`);

      if (verb === 'click' || verb === 'tap') {
        await execBridge({ op: 'press', appName, id: hit.id, rect: hit.screenRect });
      } else if (verb === 'fill') {
        await execBridge({ op: 'setValue', appName, id: hit.id, value: String(step.value ?? '') });
      } else {
        await execBridge({ op: 'hover', appName, rect: hit.screenRect });
      }
    },

    async observeSemantics() {
      const { semanticNodes } = await dumpTree();
      return semanticNodes;
    },

    async observeGeometry(viewports) {
      const widths = Array.isArray(viewports) && viewports.length > 0 ? viewports : [1280];
      const snapshots = [];
      for (const w of widths) {
        await execBridge({ op: 'resize', appName, width: w, height: options.height || 800 });
        const { snapshot } = await dumpTree(w);
        snapshots.push(snapshot);
      }
      return snapshots;
    },

    async screenshot(outPath) {
      await execBridge({ op: 'screenshot', appName, outPath });
      return outPath;
    },
  };
}

export { macosAxToSpatial, windowsUiaToSpatial } from './ax-mapper.mjs';
