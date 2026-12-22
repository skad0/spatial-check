// Android AppDriver built on ADB + UIAutomator2 XML dumps (tier1-bounds by default;
// upgrades to tier2-full-layout when an optional in-app Compose/View debug hook URL is supplied).

import { execFile } from 'node:child_process';
import fs from 'node:fs';
import { promisify } from 'node:util';
import { NATIVE_TIER2_AUDIT_RULES, TIER1_AUDIT_RULES } from '@spatial-check/stateflow/driver';
import { androidXmlToSpatial } from './xml-mapper.mjs';

const execFileAsync = promisify(execFile);

const ANDROID_KEYCODES = {
  Escape: 'KEYCODE_ESCAPE',
  Back: 'KEYCODE_BACK',
  Enter: 'KEYCODE_ENTER',
  Tab: 'KEYCODE_TAB',
  Backspace: 'KEYCODE_DEL',
  Home: 'KEYCODE_HOME',
};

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

function centerOf(rawBoundsPx) {
  return {
    x: Math.round((rawBoundsPx.x1 + rawBoundsPx.x2) / 2),
    y: Math.round((rawBoundsPx.y1 + rawBoundsPx.y2) / 2),
  };
}

/** Quote for the device shell: `adb shell a b` joins its arguments and runs the result through `sh`. */
function shellQuote(arg) {
  const text = String(arg);
  return /^[\w@%+=:,./-]+$/.test(text) ? text : `'${text.replace(/'/g, `'\\''`)}'`;
}

/** `wm size` / `wm density` print the physical value first and, when set, the override in effect. */
function effectiveValue(output, pattern) {
  const text = String(output);
  return pattern.exec(/Override[^\n]*/.exec(text)?.[0] || '') || pattern.exec(text);
}

export function createAndroidDriver(options = {}) {
  const serial = options.serial || null;
  const packageName = options.packageName || 'com.example.app';
  const tier2HookUrl = options.tier2HookUrl || null;
  const execAdb =
    options.execAdb ||
    (async (adbArgs, extra = {}) => {
      const fullArgs = serial ? ['-s', serial, ...adbArgs] : adbArgs;
      const { stdout } = await execFileAsync('adb', fullArgs, { maxBuffer: 16 * 1024 * 1024, ...extra });
      return stdout;
    });
  const runAdb = (args, extra) => execAdb(args[0] === 'shell' ? ['shell', ...args.slice(1).map(shellQuote)] : args, extra);

  const fetchHook =
    options.fetchHook ||
    (async (url) => {
      const res = await fetch(url);
      if (!res.ok) throw new Error(`Android Tier 2 hook HTTP ${res.status} on ${url}`);
      return res.text();
    });

  let screenWidthPx = options.screenWidthPx || 1080;
  let screenHeightPx = options.screenHeightPx || 2400;
  let density = options.density || 3; // 480dpi -> 3.0 -> 360dp x 800dp

  const geometryTier = tier2HookUrl ? 'tier2-full-layout' : 'tier1-bounds';
  const capabilities = {
    platform: 'android',
    supportsViewportResize: false,
    supportsHover: false,
    supportsTouchTap: true,
    geometryTier,
    supportedAuditRules: geometryTier === 'tier2-full-layout' ? [...NATIVE_TIER2_AUDIT_RULES] : [...TIER1_AUDIT_RULES],
  };

  async function dumpHierarchy() {
    const xml = tier2HookUrl ? await fetchHook(tier2HookUrl) : await runAdb(['exec-out', 'uiautomator', 'dump', '/dev/tty']);
    return androidXmlToSpatial(xml, { density, screenWidthPx, screenHeightPx, packageName });
  }

  return {
    capabilities,

    async start() {
      if (!options.screenWidthPx || !options.density) {
        try {
          const sizeOut = await runAdb(['shell', 'wm', 'size']);
          const sm = effectiveValue(sizeOut, /(\d+)x(\d+)/);
          if (sm) {
            screenWidthPx = Number(sm[1]);
            screenHeightPx = Number(sm[2]);
          }
          const densOut = await runAdb(['shell', 'wm', 'density']);
          const dm = effectiveValue(densOut, /(\d+)/);
          if (dm) density = Number(dm[1]) / 160;
        } catch {
          // Keep defaults if wm query is unavailable
        }
      }
    },

    async stop() {},

    async reset(deepLinkOrUrl) {
      if (deepLinkOrUrl) {
        await runAdb(['shell', 'am', 'start', '-W', '-a', 'android.intent.action.VIEW', '-d', deepLinkOrUrl]);
      } else {
        await runAdb(['shell', 'am', 'force-stop', packageName]);
        await runAdb(['shell', 'monkey', '-p', packageName, '-c', 'android.intent.category.LAUNCHER', '1']);
      }
    },

    async perform(step) {
      const verb = step.verb || (step.verbs && step.verbs[0]) || 'tap';

      if (verb === 'open') {
        await runAdb(['shell', 'am', 'start', '-W', '-a', 'android.intent.action.VIEW', '-d', step.url]);
        return;
      }

      if (verb === 'wait') {
        if (typeof step.durationMs === 'number') {
          await new Promise((r) => setTimeout(r, step.durationMs));
        } else if (step.target) {
          const deadline = Date.now() + 10000;
          while (Date.now() < deadline) {
            const { semanticNodes } = await dumpHierarchy();
            if (findTargetNode(semanticNodes, step.target)) return;
            await new Promise((r) => setTimeout(r, 150));
          }
          throw new Error(`AndroidDriver timeout waiting for ${JSON.stringify(step.target)}`);
        }
        return;
      }

      if (verb === 'press') {
        const keycode = ANDROID_KEYCODES[step.key] || `KEYCODE_${String(step.key || '').toUpperCase()}`;
        await runAdb(['shell', 'input', 'keyevent', keycode]);
        return;
      }

      if (step.target && step.target.kind === 'outside') {
        await runAdb(['shell', 'input', 'tap', '4', '4']);
        return;
      }

      if (verb === 'scroll') {
        const cx = Math.round(screenWidthPx / 2);
        const yStart = step.direction === 'up' ? Math.round(screenHeightPx * 0.3) : Math.round(screenHeightPx * 0.75);
        const yEnd = step.direction === 'up' ? Math.round(screenHeightPx * 0.75) : Math.round(screenHeightPx * 0.3);
        await runAdb(['shell', 'input', 'swipe', String(cx), String(yStart), String(cx), String(yEnd), '250']);
        return;
      }

      const { semanticNodes } = await dumpHierarchy();
      const targetNode = findTargetNode(semanticNodes, step.target);
      if (!targetNode) {
        throw new Error(`AndroidDriver could not find visible target ${JSON.stringify(step.target)}`);
      }
      const { x, y } = centerOf(targetNode.rawBoundsPx);

      if (verb === 'tap' || verb === 'click') {
        await runAdb(['shell', 'input', 'tap', String(x), String(y)]);
      } else if (verb === 'double-click') {
        await runAdb(['shell', 'input', 'tap', String(x), String(y)]);
        await runAdb(['shell', 'input', 'tap', String(x), String(y)]);
      } else if (verb === 'fill') {
        await runAdb(['shell', 'input', 'tap', String(x), String(y)]);
        const encoded = String(step.value ?? '').replace(/ /g, '%s');
        await runAdb(['shell', 'input', 'text', encoded]);
      } else if (verb === 'clear') {
        await runAdb(['shell', 'input', 'tap', String(x), String(y)]);
        await runAdb(['shell', 'input', 'keyevent', 'KEYCODE_MOVE_END']);
        for (let i = 0; i < 20; i++) await runAdb(['shell', 'input', 'keyevent', 'KEYCODE_DEL']);
      } else if (verb === 'swipe') {
        const b = targetNode.rawBoundsPx;
        const w = b.x2 - b.x1;
        const h = b.y2 - b.y1;
        const dx = step.direction === 'left' ? -Math.round(w * 0.4) : step.direction === 'right' ? Math.round(w * 0.4) : 0;
        const dy = step.direction === 'up' ? -Math.round(h * 0.4) : step.direction === 'down' ? Math.round(h * 0.4) : 0;
        await runAdb(['shell', 'input', 'swipe', String(x), String(y), String(x + dx), String(y + dy), '220']);
      } else {
        throw new Error(`Unsupported AndroidDriver verb "${verb}"`);
      }
    },

    async observeSemantics() {
      const { semanticNodes } = await dumpHierarchy();
      return semanticNodes;
    },

    async observeGeometry() {
      const { snapshot } = await dumpHierarchy();
      return [snapshot];
    },

    async screenshot(outPath) {
      const pngBuf = await runAdb(['exec-out', 'screencap', '-p'], { encoding: 'buffer' });
      fs.writeFileSync(outPath, pngBuf);
      return outPath;
    },
  };
}

export { androidXmlToSpatial, parseAndroidBounds, parseUiAutomatorXml } from './xml-mapper.mjs';
