// Playwright & CDP adapter for spatial-check.
// Zero runtime dependencies — works with any Playwright Page instance.

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { audit, roundPx } from './audit.mjs';
import { diff } from './diff.mjs';
import { formatCompactForAgent, formatReport } from './format.mjs';
import { captureDomSnapshot } from './probe.mjs';

export { audit, diff, formatReport, formatCompactForAgent, captureDomSnapshot };

function defaultViewportId(width) {
  if (width >= 1024) return `desktop-${width}`;
  if (width >= 640) return `tablet-${width}`;
  return `mobile-${width}`;
}

function normalizeViewports(viewports, defaultHeight) {
  const list = Array.isArray(viewports) && viewports.length > 0 ? viewports : [1280, 390];
  return list.map((vp) => {
    if (typeof vp === 'number') {
      return { id: defaultViewportId(vp), width: Math.round(vp), height: defaultHeight };
    }
    const width = Math.round(vp.width || vp.viewportWidthPx || 1280);
    const height = Math.round(vp.height || vp.viewportHeightPx || defaultHeight);
    return { id: vp.id || vp.viewportId || defaultViewportId(width), width, height };
  });
}

const SETTLE_LIMIT_MS = 2000;

/**
 * Wait until the layout stops moving: two frames, web fonts, and every CSS transition or animation
 * that ends (at most 2 s). Looping animations are not waited for.
 */
export async function settleLayout(page) {
  await page.evaluate(async (limitMs) => {
    const nextFrame = () => new Promise((resolve) => requestAnimationFrame(resolve));
    const deadline = new Promise((resolve) => setTimeout(resolve, limitMs, 'timeout'));
    const isEnding = (a) => a.playState === 'running' && Number.isFinite(a.effect?.getComputedTiming().endTime);
    await nextFrame();
    if (document.fonts?.status === 'loading') await Promise.race([document.fonts.ready, deadline]);
    // Loop: finishing one animation can start the next.
    for (;;) {
      const running = (document.getAnimations?.() || []).filter(isEnding);
      if (running.length === 0) break;
      const finished = Promise.allSettled(running.map((a) => a.finished));
      if ((await Promise.race([finished, deadline])) === 'timeout') break;
      await nextFrame();
    }
    await nextFrame();
  }, SETTLE_LIMIT_MS);
}

/**
 * Capture SpatialSnapshot[] across one or more viewports, then restore the page's size.
 *
 * A viewport the page already has is captured in place, so nothing on the page sees a resize. Pages
 * whose size Playwright does not manage (`viewport: null`, CDP connections) are resized with a CDP
 * override. That override is not used otherwise: clearing it also drops a size set earlier with
 * `page.setViewportSize()`.
 *
 * `beforeCapture(page, viewport)` runs at each viewport once the page has settled at its new size.
 */
export async function capture(page, options = {}) {
  const { beforeCapture } = options;
  if (beforeCapture !== undefined && typeof beforeCapture !== 'function') {
    throw new TypeError('capture: beforeCapture must be a function');
  }
  const height = options.height ?? 900;
  const viewports = normalizeViewports(options.viewports, height);
  const rootSelector = options.rootSelector;
  const ignoreSelectors = options.ignoreSelectors;
  const maxTextLength = options.maxTextLength;
  const forbiddenText = Array.isArray(options.forbiddenText)
    ? options.forbiddenText.map((p) => (p instanceof RegExp ? p.source : String(p)))
    : options.forbiddenText instanceof RegExp
      ? [options.forbiddenText.source]
      : typeof options.forbiddenText === 'string'
        ? [options.forbiddenText]
        : undefined;

  const { idAttributes } = options;
  const isAttribute = (name) => typeof name === 'string' && /^[a-z_:][\w:.-]*$/i.test(name);
  if (idAttributes !== undefined && !(Array.isArray(idAttributes) && idAttributes.length > 0 && idAttributes.every(isAttribute))) {
    throw new TypeError('capture: idAttributes must be a list of attribute names, e.g. ["id", "data-testid"]');
  }

  let cdp = null;
  let origViewport = null;
  try {
    origViewport = typeof page.viewportSize === 'function' ? page.viewportSize() : null;
    if (!origViewport && typeof page.context === 'function' && typeof page.context().newCDPSession === 'function') {
      try {
        cdp = await page.context().newCDPSession(page);
      } catch {
        cdp = null;
      }
    }

    const snapshots = [];
    let current = origViewport;
    for (const vp of viewports) {
      if (cdp) {
        await cdp.send('Emulation.setDeviceMetricsOverride', {
          width: vp.width,
          height: vp.height,
          deviceScaleFactor: 1,
          mobile: false,
        });
      } else if (current?.width !== vp.width || current?.height !== vp.height) {
        current = { width: vp.width, height: vp.height };
        await page.setViewportSize(current);
      }
      await settleLayout(page);
      if (beforeCapture) {
        await beforeCapture(page, vp);
        await settleLayout(page);
      }
      const snap = await page.evaluate(captureDomSnapshot, {
        viewportId: vp.id,
        viewportWidthPx: vp.width,
        viewportHeightPx: vp.height,
        rootSelector,
        ignoreSelectors,
        ...(idAttributes ? { idAttributes } : {}),
        ...(maxTextLength ? { maxTextLength } : {}),
        ...(forbiddenText ? { forbiddenText } : {}),
      });
      snapshots.push(snap);
    }
    return snapshots;
  } finally {
    if (cdp) {
      await cdp.send('Emulation.clearDeviceMetricsOverride').catch(() => {});
      await cdp.detach().catch(() => {});
    } else if (origViewport) {
      await page.setViewportSize(origViewport).catch(() => {});
    }
  }
}

export async function auditPage(page, options = {}) {
  const t0 = performance.now();
  const snapshots = await capture(page, options);
  const report = audit(snapshots, options);
  report.durationMs = roundPx(performance.now() - t0);
  return report;
}

export async function runJourney(page, options = {}) {
  const t0 = performance.now();
  const viewports = options.viewports ?? [1280, 390];
  const height = options.height ?? 900;
  const steps = Array.isArray(options.steps) ? options.steps : [];
  const baseRules = options.rules || {};
  const captureBase = {
    viewports,
    height,
    rootSelector: options.rootSelector,
    ignoreSelectors: options.ignoreSelectors,
    beforeCapture: options.beforeCapture,
    idAttributes: options.idAttributes,
  };

  const results = [];
  let prevSnapshots = null;
  let totalFindings = 0;
  let allOk = true;

  for (let i = 0; i < steps.length; i++) {
    const step = steps[i];
    if (typeof step.act === 'function') {
      await step.act(page);
      await settleLayout(page);
    }
    const snapshots = await capture(page, captureBase);
    const stepOpts = { ...baseRules, ...(step.rules || {}) };
    const auditReport = audit(snapshots, stepOpts);
    const diffReport = step.diffFromPrev && prevSnapshots ? diff(prevSnapshots, snapshots, stepOpts) : null;
    const stepOk = auditReport.ok && (!diffReport || diffReport.ok);
    if (!stepOk) allOk = false;
    totalFindings += auditReport.findings.length + (diffReport ? diffReport.findings.length : 0);

    results.push({
      name: step.name || `step-${i + 1}`,
      ok: stepOk,
      snapshots,
      audit: auditReport,
      ...(diffReport ? { diff: diffReport } : {}),
    });
    prevSnapshots = snapshots;
  }

  return {
    ok: allOk,
    steps: results,
    totalFindings,
    durationMs: roundPx(performance.now() - t0),
  };
}

export const spatialMatchers = {
  async toPassSpatialAudit(received, options = {}) {
    let report;
    if (received && typeof received.evaluate === 'function') {
      report = await auditPage(received, options);
    } else if (Array.isArray(received)) {
      report = audit(received, options);
    } else if (received && typeof received === 'object' && Array.isArray(received.findings)) {
      report = received;
    } else {
      return {
        pass: false,
        message: () => 'toPassSpatialAudit expects a Playwright Page, SpatialSnapshot[], or SpatialReport',
      };
    }

    const pass = Boolean(report.ok);
    return {
      pass,
      message: () =>
        pass
          ? `Expected spatial audit to fail, but it passed:\n${formatReport(report)}`
          : `Expected spatial audit to pass:\n${formatReport(report)}`,
    };
  },

  toHaveNoSpatialRegressions(received) {
    if (!received || typeof received !== 'object' || !Array.isArray(received.findings)) {
      return {
        pass: false,
        message: () => 'toHaveNoSpatialRegressions expects a SpatialReport returned by diff()',
      };
    }
    const pass = Boolean(received.ok);
    return {
      pass,
      message: () =>
        pass
          ? `Expected spatial regressions, but none were found:\n${formatReport(received)}`
          : `Expected no spatial regressions:\n${formatReport(received)}`,
    };
  },

  toPassAllSteps(received) {
    if (!received || typeof received !== 'object' || !Array.isArray(received.steps)) {
      return {
        pass: false,
        message: () => 'toPassAllSteps expects a JourneyResult returned by runJourney()',
      };
    }
    const pass = Boolean(received.ok);
    const failedLines = received.steps
      .filter((s) => !s.ok)
      .map((s) => {
        const parts = [`Step "${s.name}":`];
        if (s.audit && !s.audit.ok) parts.push(formatReport(s.audit));
        if (s.diff && !s.diff.ok) parts.push(formatReport(s.diff));
        return parts.join('\n');
      })
      .join('\n\n');

    return {
      pass,
      message: () =>
        pass
          ? `Expected journey to have failing steps, but all ${received.steps.length} step(s) passed`
          : `Expected all journey steps to pass (${received.totalFindings} total finding(s)):\n\n${failedLines}`,
    };
  },
};

function resolvePlaywrightEntry(basePath) {
  if (!basePath) return null;
  if (fs.existsSync(basePath) && fs.statSync(basePath).isFile()) return basePath;
  for (const rel of ['index.mjs', 'index.js']) {
    const candidate = path.join(basePath, rel);
    if (fs.existsSync(candidate)) return candidate;
  }
  return null;
}

/**
 * Dynamically resolve Playwright without declaring a runtime dependency.
 * Checks standard packages, process.env.PLAYWRIGHT_PATH, and local dev fallback.
 */
export async function loadPlaywright() {
  for (const specifier of ['playwright', 'playwright-core', '@playwright/test']) {
    try {
      const mod = await import(specifier);
      const chromium = mod.chromium || mod.default?.chromium;
      if (chromium) return { chromium, module: mod };
    } catch {
      // try next candidate
    }
  }

  const candidatePaths = [process.env.PLAYWRIGHT_PATH].filter(Boolean);

  for (const p of candidatePaths) {
    const entry = resolvePlaywrightEntry(p);
    if (!entry) continue;
    try {
      const mod = await import(pathToFileURL(entry).href);
      const chromium = mod.chromium || mod.default?.chromium;
      if (chromium) return { chromium, module: mod };
    } catch {
      // try next candidate
    }
  }

  throw new Error(
    'Playwright is required for live browser audits. Install "playwright" or set PLAYWRIGHT_PATH.',
  );
}

function findCachedChromiumExecutable() {
  if (process.env.CHROME_PATH && fs.existsSync(process.env.CHROME_PATH)) {
    return process.env.CHROME_PATH;
  }
  const cacheDirs = [
    path.join(os.homedir(), 'Library/Caches/ms-playwright'),
    path.join(os.homedir(), '.cache/ms-playwright'),
  ];
  for (const dir of cacheDirs) {
    if (!fs.existsSync(dir)) continue;
    let entries = [];
    try {
      entries = fs.readdirSync(dir).sort().reverse();
    } catch {
      continue;
    }
    for (const name of entries) {
      if (name.startsWith('chromium_headless_shell-')) {
        for (const sub of [
          'chrome-headless-shell-mac-arm64/chrome-headless-shell',
          'chrome-headless-shell-mac-x64/chrome-headless-shell',
          'chrome-headless-shell-linux/chrome-headless-shell',
        ]) {
          const full = path.join(dir, name, sub);
          if (fs.existsSync(full)) return full;
        }
      }
      if (name.startsWith('chromium-')) {
        for (const sub of [
          'chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing',
          'chrome-mac-x64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing',
          'chrome-linux/chrome',
        ]) {
          const full = path.join(dir, name, sub);
          if (fs.existsSync(full)) return full;
        }
      }
    }
  }
  for (const sysPath of [
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/Applications/Chromium.app/Contents/MacOS/Chromium',
    '/usr/bin/chromium',
    '/usr/bin/google-chrome',
  ]) {
    if (fs.existsSync(sysPath)) return sysPath;
  }
  return null;
}

/**
 * Launch headless Chromium via Playwright, falling back to any cached
 * Playwright Chromium or system Chrome binary if the exact bundled revision is absent.
 */
export async function launchChromium(options = {}) {
  const { chromium } = await loadPlaywright();
  const launchOpts = { headless: true, ...options };
  if (launchOpts.executablePath) {
    return chromium.launch(launchOpts);
  }
  try {
    return await chromium.launch(launchOpts);
  } catch (err) {
    const fallback = findCachedChromiumExecutable();
    if (!fallback) throw err;
    return chromium.launch({ ...launchOpts, executablePath: fallback });
  }
}
