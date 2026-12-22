// Android AppDriver built on ADB + UIAutomator2 XML dumps (tier1-bounds by default;
// upgrades to tier2-full-layout when an optional in-app Compose/View debug hook URL is supplied).

import { execFile } from 'node:child_process';
import fs from 'node:fs';
import { promisify } from 'node:util';
import { NATIVE_TIER2_AUDIT_RULES, TIER1_AUDIT_RULES, findSemanticTarget, pointOutside, waitForSemanticTarget } from '@spatial-check/stateflow/driver';
import { androidXmlToSpatial } from './xml-mapper.mjs';

const execFileAsync = promisify(execFile);

const ANDROID_KEYCODES = {
  Escape: 'KEYCODE_ESCAPE',
  Back: 'KEYCODE_BACK',
  Enter: 'KEYCODE_ENTER',
  Tab: 'KEYCODE_TAB',
  Backspace: 'KEYCODE_DEL',
  Home: 'KEYCODE_HOME',
  End: 'KEYCODE_MOVE_END',
  Delete: 'KEYCODE_FORWARD_DEL',
  ArrowUp: 'KEYCODE_DPAD_UP',
  ArrowDown: 'KEYCODE_DPAD_DOWN',
  ArrowLeft: 'KEYCODE_DPAD_LEFT',
  ArrowRight: 'KEYCODE_DPAD_RIGHT',
  PageUp: 'KEYCODE_PAGE_UP',
  PageDown: 'KEYCODE_PAGE_DOWN',
};

/** Start and end of the finger, as shares of the screen. It moves against the direction of scrolling. */
const SCROLL_DRAGS = {
  down: [0.5, 0.75, 0.5, 0.3],
  up: [0.5, 0.3, 0.5, 0.75],
  right: [0.8, 0.5, 0.2, 0.5],
  left: [0.2, 0.5, 0.8, 0.5],
};
const MAX_SCROLLS = 20;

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
  const actionTimeoutMs = options.actionTimeoutMs ?? 10000;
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
    // UIAutomator reports trouble as text. An empty screen would satisfy every `not see`.
    if (!/<hierarchy[\s>]/.test(xml)) throw new Error(`no UI dump: ${String(xml).trim().slice(0, 200) || 'empty output'}`);
    const dump = androidXmlToSpatial(xml, { density, screenWidthPx, screenHeightPx, packageName });
    if (dump.snapshot.nodes.length === 0) throw new Error('no UI dump: the screen has no views');
    return dump;
  }

  const waitForTarget = (target) => waitForSemanticTarget(async () => (await dumpHierarchy()).semanticNodes, target, actionTimeoutMs);

  /** Screen size as currently rotated. */
  const screenOf = ({ snapshot }) => ({ w: snapshot.viewportWidthPx * density, h: snapshot.viewportHeightPx * density });

  const swipe = (x1, y1, x2, y2, ms) => runAdb(['shell', 'input', 'swipe', ...[x1, y1, x2, y2].map((v) => String(Math.round(v))), String(ms)]);

  async function scroll(direction, dump) {
    const { w, h } = screenOf(dump);
    const [x1, y1, x2, y2] = SCROLL_DRAGS[direction];
    await swipe(x1 * w, y1 * h, x2 * w, y2 * h, 250);
  }

  /** Scroll down to the end, then up to the start, until the target is on screen. */
  async function scrollTo(target) {
    for (const direction of ['down', 'up']) {
      let seen = null;
      for (let i = 0; i < MAX_SCROLLS; i++) {
        const dump = await dumpHierarchy();
        if (findSemanticTarget(dump.semanticNodes, target)) return;
        const current = JSON.stringify(dump.snapshot.nodes);
        if (current === seen) break;
        seen = current;
        await scroll(direction, dump);
      }
    }
    throw new Error(`could not scroll to ${JSON.stringify(target)}`);
  }

  /** Empty the focused field. `fill` replaces what is there, as on the web. */
  async function clearField({ text }) {
    const deletions = Array(Math.max(20, text.length)).fill('KEYCODE_DEL');
    await runAdb(['shell', 'input', 'keyevent', 'KEYCODE_MOVE_END', ...deletions]);
  }

  return {
    capabilities,

    async start() {
      if (!options.screenWidthPx || !options.density) {
        try {
          const size = effectiveValue(await runAdb(['shell', 'wm', 'size']), /(\d+)x(\d+)/);
          if (size && !options.screenWidthPx) [screenWidthPx, screenHeightPx] = [Number(size[1]), Number(size[2])];
          const dpi = effectiveValue(await runAdb(['shell', 'wm', 'density']), /(\d+)/);
          if (dpi && !options.density) density = Number(dpi[1]) / 160;
        } catch {
          // Keep defaults if wm query is unavailable
        }
      }
    },

    async stop() {},

    async reset(deepLinkOrUrl) {
      if (deepLinkOrUrl) {
        // Opening a link in a running app would keep the menus and data of the previous run.
        if (options.packageName) await runAdb(['shell', 'am', 'force-stop', packageName]);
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
          await waitForTarget(step.target);
        }
        return;
      }

      if (verb === 'press') {
        if (/.\+./.test(step.key)) throw new Error(`AndroidDriver cannot press the combination "${step.key}"`);
        const keycode = ANDROID_KEYCODES[step.key] || `KEYCODE_${String(step.key || '').toUpperCase()}`;
        await runAdb(['shell', 'input', 'keyevent', keycode]);
        return;
      }

      if (step.target && step.target.kind === 'outside') {
        const { x, y } = pointOutside((await dumpHierarchy()).snapshot);
        await runAdb(['shell', 'input', 'tap', String(Math.round(x * density)), String(Math.round(y * density))]);
        return;
      }

      if (verb === 'scroll') {
        if (step.target) await scrollTo(step.target);
        else await scroll(step.direction || 'down', await dumpHierarchy());
        return;
      }

      let targetNode;
      if (verb === 'swipe' && !step.target) {
        const { w, h } = screenOf(await dumpHierarchy());
        targetNode = { rawBoundsPx: { x1: 0, y1: 0, x2: w, y2: h } };
      } else {
        targetNode = await waitForTarget(step.target);
      }
      const { x, y } = centerOf(targetNode.rawBoundsPx);

      if (verb === 'tap' || verb === 'click') {
        await runAdb(['shell', 'input', 'tap', String(x), String(y)]);
      } else if (verb === 'double-click') {
        await runAdb(['shell', 'input', 'tap', String(x), String(y)]);
        await runAdb(['shell', 'input', 'tap', String(x), String(y)]);
      } else if (verb === 'fill') {
        await runAdb(['shell', 'input', 'tap', String(x), String(y)]);
        await clearField(targetNode);
        const encoded = String(step.value ?? '').replace(/ /g, '%s');
        if (encoded) await runAdb(['shell', 'input', 'text', encoded]);
      } else if (verb === 'clear') {
        await runAdb(['shell', 'input', 'tap', String(x), String(y)]);
        await clearField(targetNode);
      } else if (verb === 'swipe') {
        const b = targetNode.rawBoundsPx;
        const w = b.x2 - b.x1;
        const h = b.y2 - b.y1;
        const dx = step.direction === 'left' ? -Math.round(w * 0.4) : step.direction === 'right' ? Math.round(w * 0.4) : 0;
        const dy = step.direction === 'up' ? -Math.round(h * 0.4) : step.direction === 'down' ? Math.round(h * 0.4) : 0;
        await swipe(x, y, x + dx, y + dy, 220);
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
