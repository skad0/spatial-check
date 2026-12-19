// Web & Electron/Tauri AppDriver (tier2-full-layout) built on Playwright + CDP.
// Supports managed headless Chromium, injected Playwright Page, or Electron/Tauri connectOverCDP.

import { capture, launchChromium, loadPlaywright } from '@spatial-check/core/playwright';
import { TIER2_AUDIT_RULES } from '@spatial-check/stateflow/driver';

/**
 * Self-contained in-page semantic/ARIA tree observer (zero external closures).
 * Walks visible elements including open shadow roots for `see` / `not see` assertions.
 */
export function captureSemanticTree() {
  const SKIP = new Set(['SCRIPT', 'STYLE', 'NOSCRIPT', 'TEMPLATE', 'META', 'LINK', 'HEAD', 'TITLE']);
  const TAG_ROLES = {
    h1: 'heading', h2: 'heading', h3: 'heading', h4: 'heading', h5: 'heading', h6: 'heading',
    button: 'button', a: 'link', nav: 'navigation', header: 'banner', footer: 'contentinfo',
    main: 'main', ul: 'list', ol: 'list', li: 'listitem', dialog: 'dialog', form: 'form',
    input: 'textbox', textarea: 'textbox', select: 'combobox', img: 'img',
  };
  const out = [];

  const walk = (el, win) => {
    if (!el || el.nodeType !== 1 || SKIP.has(el.tagName)) return;
    const cs = win.getComputedStyle(el);
    if (cs.display === 'none' || cs.visibility === 'hidden' || parseFloat(cs.opacity) === 0) return;
    if (el.getAttribute && el.getAttribute('aria-hidden') === 'true') return;

    const r = el.getBoundingClientRect();
    const visible = r.width > 0 || r.height > 0;
    const tag = el.tagName.toLowerCase();
    const role = (el.getAttribute && el.getAttribute('role')) || TAG_ROLES[tag] || null;
    const ariaLabel = (el.getAttribute && el.getAttribute('aria-label')) || '';
    const placeholder = (el.getAttribute && el.getAttribute('placeholder')) || '';
    const alt = (el.getAttribute && el.getAttribute('alt')) || '';
    const directText = (el.innerText || el.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 240);

    if (visible && (role || ariaLabel || directText)) {
      out.push({
        role,
        name: ariaLabel || directText || placeholder || alt,
        label: ariaLabel || placeholder || alt || directText,
        text: directText,
        visible: true,
      });
    }

    for (const ch of Array.from(el.children || [])) walk(ch, win);
    if (el.shadowRoot && el.shadowRoot.children) {
      for (const ch of Array.from(el.shadowRoot.children)) walk(ch, win);
    }
  };

  if (document.body) walk(document.body, window);
  return out;
}

async function settleLayout(page) {
  await page.evaluate(
    () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))),
  );
}

async function firstVisibleLocator(candidates) {
  for (const loc of candidates) {
    if (!loc) continue;
    try {
      const first = typeof loc.first === 'function' ? loc.first() : loc;
      if (typeof first.count === 'function') {
        const c = await first.count();
        if (c > 0) return first;
      } else {
        return first;
      }
    } catch {
      // try next candidate
    }
  }
  return candidates[candidates.length - 1];
}

export async function resolveSemanticLocator(page, target, verb) {
  if (!target) return null;

  // Explicit role + accessible name
  if (target.role && target.name) {
    const role = target.role === 'input' ? 'textbox' : target.role;
    return page.getByRole(role, { name: target.name }).first();
  }

  // Plain text target — smart semantic priority depending on action verb
  const text = target.text || target.raw || '';
  if (verb === 'fill' || verb === 'clear' || verb === 'select') {
    const cands = [
      typeof page.getByLabel === 'function' ? page.getByLabel(text) : null,
      typeof page.getByPlaceholder === 'function' ? page.getByPlaceholder(text) : null,
      typeof page.getByRole === 'function' ? page.getByRole(verb === 'select' ? 'combobox' : 'textbox', { name: text }) : null,
      typeof page.getByTestId === 'function' ? page.getByTestId(text) : null,
    ].filter(Boolean);
    return firstVisibleLocator(cands);
  }

  if (verb === 'click' || verb === 'double-click' || verb === 'tap' || verb === 'hover') {
    const cands = [
      typeof page.getByRole === 'function' ? page.getByRole('button', { name: text }) : null,
      typeof page.getByRole === 'function' ? page.getByRole('menuitem', { name: text }) : null,
      typeof page.getByRole === 'function' ? page.getByRole('link', { name: text }) : null,
      typeof page.getByRole === 'function' ? page.getByRole('tab', { name: text }) : null,
      typeof page.getByText === 'function' ? page.getByText(text) : null,
      typeof page.getByTestId === 'function' ? page.getByTestId(text) : null,
    ].filter(Boolean);
    return firstVisibleLocator(cands);
  }

  return typeof page.getByText === 'function' ? page.getByText(text).first() : page.locator(text).first();
}

export function createWebDriver(options = {}) {
  const injectedPage = options.page || null;
  const cdpUrl = options.cdpUrl || null;
  const launch = options.launchBrowser || launchChromium;
  const connectCdp = options.connectOverCDP || null;
  const defaultHeight = options.height ?? 900;
  const rootSelector = options.rootSelector;
  const ignoreSelectors = options.ignoreSelectors;

  let browser = null;
  let page = injectedPage;
  let ownsBrowser = false;

  const capabilities = {
    platform: options.platform || (cdpUrl ? 'electron' : 'web'),
    supportsViewportResize: true,
    supportsHover: true,
    supportsTouchTap: true,
    geometryTier: 'tier2-full-layout',
    supportedAuditRules: [...TIER2_AUDIT_RULES],
  };

  async function ensurePage() {
    if (page && (!page.isClosed || !page.isClosed())) return page;
    if (cdpUrl) {
      if (connectCdp) {
        browser = await connectCdp(cdpUrl);
      } else {
        const { chromium } = await loadPlaywright();
        browser = await chromium.connectOverCDP(cdpUrl);
      }
      const contexts = typeof browser.contexts === 'function' ? browser.contexts() : [];
      const pages = contexts[0] && typeof contexts[0].pages === 'function' ? contexts[0].pages() : [];
      page = pages[0] || (await browser.newPage({ viewport: { width: 1280, height: defaultHeight } }));
      ownsBrowser = false; // never kill an attached Electron/Tauri process
      return page;
    }
    browser = await launch(options.launchOptions || {});
    ownsBrowser = true;
    try {
      page = await browser.newPage({ viewport: { width: 1280, height: defaultHeight } });
    } catch (err) {
      await browser.close().catch(() => {});
      browser = null;
      ownsBrowser = false;
      throw err;
    }
    return page;
  }

  return {
    capabilities,

    async start() {
      await ensurePage();
    },

    async stop() {
      if (ownsBrowser && browser && typeof browser.close === 'function') {
        await browser.close().catch(() => {});
      }
      if (ownsBrowser) {
        browser = null;
        page = null;
      }
    },

    async reset(entryUrl) {
      const p = await ensurePage();
      if (entryUrl) {
        await p.goto(entryUrl, { waitUntil: 'load', timeout: 20000 });
        await settleLayout(p);
      }
    },

    async perform(step) {
      const p = await ensurePage();
      const verb = step.verb || (step.verbs && step.verbs[0]) || 'click';

      if (verb === 'open') {
        await p.goto(step.url, { waitUntil: 'load', timeout: 20000 });
        await settleLayout(p);
        return;
      }

      if (verb === 'wait') {
        if (typeof step.durationMs === 'number') {
          await new Promise((r) => setTimeout(r, step.durationMs));
        } else if (step.target) {
          const loc = await resolveSemanticLocator(p, step.target, 'wait');
          if (loc && typeof loc.waitFor === 'function') {
            await loc.waitFor({ state: 'visible', timeout: 15000 });
          }
        }
        return;
      }

      if (verb === 'press') {
        await p.keyboard.press(step.key);
        await settleLayout(p);
        return;
      }

      if (step.target && step.target.kind === 'outside') {
        await p.mouse.click(2, 2);
        await settleLayout(p);
        return;
      }

      if (verb === 'scroll') {
        if (step.target) {
          const loc = await resolveSemanticLocator(p, step.target, 'scroll');
          if (loc && typeof loc.scrollIntoViewIfNeeded === 'function') {
            await loc.scrollIntoViewIfNeeded();
          }
        } else {
          const dy = step.direction === 'up' ? -400 : 400;
          const dx = step.direction === 'left' ? -300 : step.direction === 'right' ? 300 : 0;
          await p.evaluate(({ x, y }) => window.scrollBy(x, y), { x: dx, y: dy });
        }
        await settleLayout(p);
        return;
      }

      const loc = await resolveSemanticLocator(p, step.target, verb);
      if (!loc) throw new Error(`WebDriver cannot resolve target for verb "${verb}"`);

      if (verb === 'click') {
        await loc.click();
      } else if (verb === 'double-click') {
        await loc.dblclick();
      } else if (verb === 'tap') {
        if (typeof loc.tap === 'function') {
          try {
            await loc.tap();
          } catch {
            // Non-touch Playwright context throws on tap() -> cleanly fall back to click()
            await loc.click();
          }
        } else {
          await loc.click();
        }
      } else if (verb === 'hover') {
        await loc.hover();
      } else if (verb === 'fill') {
        await loc.fill(String(step.value ?? ''));
      } else if (verb === 'clear') {
        if (typeof loc.clear === 'function') await loc.clear();
        else await loc.fill('');
      } else if (verb === 'select') {
        await loc.selectOption(String(step.value ?? ''));
      } else if (verb === 'swipe') {
        const box = typeof loc.boundingBox === 'function' ? await loc.boundingBox() : null;
        if (box) {
          const cx = box.x + box.width / 2;
          const cy = box.y + box.height / 2;
          const dx = step.direction === 'left' ? -box.width * 0.4 : step.direction === 'right' ? box.width * 0.4 : 0;
          const dy = step.direction === 'up' ? -box.height * 0.4 : step.direction === 'down' ? box.height * 0.4 : 0;
          await p.mouse.move(cx, cy);
          await p.mouse.down();
          await p.mouse.move(cx + dx, cy + dy, { steps: 5 });
          await p.mouse.up();
        }
      } else {
        throw new Error(`Unsupported WebDriver verb "${verb}"`);
      }

      await settleLayout(p);
    },

    async observeSemantics() {
      const p = await ensurePage();
      return p.evaluate(captureSemanticTree);
    },

    async observeGeometry(viewports) {
      const p = await ensurePage();
      return capture(p, {
        viewports: viewports || [1280, 390],
        height: defaultHeight,
        rootSelector,
        ignoreSelectors,
      });
    },

    async screenshot(outPath) {
      const p = await ensurePage();
      await p.screenshot({ path: outPath, fullPage: false });
      return outPath;
    },
  };
}
