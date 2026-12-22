// Web & Electron/Tauri AppDriver (tier2-full-layout) built on Playwright + CDP.
// Supports managed headless Chromium, injected Playwright Page, or Electron/Tauri connectOverCDP.

import { capture, launchChromium, loadPlaywright, settleLayout } from '@spatial-check/core/playwright';
import { TIER2_AUDIT_RULES } from '@spatial-check/stateflow/driver';

/**
 * Self-contained in-page semantic/ARIA tree observer (zero external closures).
 *
 * Returns a root node holding all visible text, then one node per visible element with a role or
 * ARIA label. `parentId` points at the nearest such ancestor. Covers open shadow roots and
 * same-origin iframes.
 */
export function captureSemanticTree() {
  const SKIP = new Set(['SCRIPT', 'STYLE', 'NOSCRIPT', 'TEMPLATE', 'META', 'LINK', 'HEAD', 'TITLE']);
  const TAG_ROLES = {
    h1: 'heading', h2: 'heading', h3: 'heading', h4: 'heading', h5: 'heading', h6: 'heading',
    button: 'button', a: 'link', nav: 'navigation', header: 'banner', footer: 'contentinfo',
    main: 'main', aside: 'complementary', article: 'article', ul: 'list', ol: 'list', menu: 'list', li: 'listitem',
    dialog: 'dialog', form: 'form', textarea: 'textbox', img: 'img', option: 'option', progress: 'progressbar',
    output: 'status', table: 'table', tr: 'row', td: 'cell', th: 'columnheader',
  };
  const INPUT_ROLES = {
    checkbox: 'checkbox', radio: 'radio', range: 'slider', number: 'spinbutton', search: 'searchbox',
    button: 'button', submit: 'button', reset: 'button', image: 'button',
  };
  const CONTROLS = new Set(['INPUT', 'SELECT', 'TEXTAREA', 'BUTTON']);
  const out = [];

  const clean = (text) => String(text || '').replace(/\s+/g, ' ').trim();
  const attr = (el, name) => (typeof el.getAttribute === 'function' && el.getAttribute(name)) || '';

  const roleOf = (el, tag) => {
    const explicit = attr(el, 'role').trim().split(/\s+/)[0];
    if (explicit) return explicit;
    if (tag === 'input') return INPUT_ROLES[(attr(el, 'type') || 'text').toLowerCase()] || 'textbox';
    if (tag === 'select') return el.multiple || el.size > 1 ? 'listbox' : 'combobox';
    return TAG_ROLES[tag] || null;
  };

  // Text of a <label>, without the options or value of a control nested inside it.
  const labelText = (node) => {
    let text = '';
    for (const child of Array.from(node.childNodes || [])) {
      if (child.nodeType === 3) text += child.nodeValue;
      else if (child.nodeType === 1 && !CONTROLS.has(child.tagName)) text += ` ${labelText(child)} `;
    }
    return text;
  };

  const authoredName = (el, tag) => {
    const ids = attr(el, 'aria-labelledby').split(/\s+/).filter(Boolean);
    if (ids.length > 0 && typeof el.getRootNode === 'function') {
      const scope = el.getRootNode();
      const named = clean(ids.map((id) => scope.getElementById?.(id)?.textContent || '').join(' '));
      if (named) return named;
    }
    const aria = clean(attr(el, 'aria-label'));
    if (aria) return aria;
    const type = tag === 'input' ? attr(el, 'type').toLowerCase() : '';
    if (type === 'button' || type === 'submit' || type === 'reset') {
      return clean(el.value) || (type === 'submit' ? 'Submit' : type === 'reset' ? 'Reset' : '');
    }
    if (el.labels && el.labels.length > 0) {
      const labelled = clean(Array.from(el.labels).map(labelText).join(' '));
      if (labelled) return labelled;
    }
    return '';
  };

  /**
   * Visits an element and returns what it contributes to its ancestors: `text` is what a user sees,
   * `name` is what assistive technology reads (no aria-hidden content).
   */
  const walk = (el, win, parentId, hiddenFromAt, inFixed) => {
    const nothing = { text: '', name: '' };
    if (!el || el.nodeType !== 1 || SKIP.has(el.tagName)) return nothing;
    const cs = win.getComputedStyle(el);
    if (cs.display === 'none' || parseFloat(cs.opacity) === 0) return nothing;
    const isContents = cs.display === 'contents';
    // False for content the browser skips, e.g. inside a closed <details>.
    if (!isContents && typeof el.checkVisibility === 'function' && !el.checkVisibility()) return nothing;

    const tag = el.tagName.toLowerCase();
    const r = el.getBoundingClientRect();
    const isAnchored = inFixed || cs.position === 'fixed';
    // Fixed content outside the viewport cannot be scrolled to: a closed off-canvas drawer.
    const isOffscreen =
      isAnchored && win === window && r.width > 0 && r.height > 0 &&
      (r.right <= 0 || r.bottom <= 0 || r.left >= window.innerWidth || r.top >= window.innerHeight);
    // `visibility` can be turned back on by a descendant, so only this element's own content is hidden.
    const isShown = !isOffscreen && cs.visibility !== 'hidden' && cs.visibility !== 'collapse' && (isContents || r.width > 0 || r.height > 0);
    const isAtHidden = hiddenFromAt || attr(el, 'aria-hidden') === 'true' || (typeof el.hasAttribute === 'function' && el.hasAttribute('inert'));
    const role = roleOf(el, tag);
    const ariaName = authoredName(el, tag);

    let node = null;
    if (isShown && !isAtHidden && (role || ariaName)) {
      node = { id: `s${out.length}`, parentId, role, name: '', label: '', text: '', visible: true };
      out.push(node);
    }
    const scopeId = node ? node.id : parentId;

    let text = '';
    let name = '';
    const add = (part) => {
      text += part.text;
      name += part.name;
    };
    if (tag === 'select') {
      const chosen = Array.from(el.selectedOptions || []).map((o) => o.textContent).join(' ');
      if (isShown) add({ text: chosen, name: '' });
    } else if (tag !== 'textarea') {
      const children = [...Array.from(el.shadowRoot?.childNodes || []), ...Array.from(el.childNodes || [])];
      const isClosed = tag === 'details' && !el.open;
      for (const child of children) {
        if (isClosed && child.tagName !== 'SUMMARY') continue;
        if (child.nodeType === 3) {
          if (cs.visibility !== 'hidden') add({ text: isShown ? child.nodeValue : '', name: child.nodeValue });
        } else {
          add(walk(child, win, scopeId, isAtHidden, isAnchored));
        }
      }
      if (tag === 'iframe') {
        try {
          const doc = el.contentDocument;
          if (doc && doc.body && el.contentWindow) add(walk(doc.body, el.contentWindow, scopeId, isAtHidden, isAnchored));
        } catch {
          // Cross-origin iframe: not observable from this page.
        }
      }
    }

    if (node) {
      const placeholder = clean(attr(el, 'placeholder'));
      const alt = clean(attr(el, 'alt'));
      node.text = clean(text);
      node.name = ariaName || clean(name) || alt || placeholder || clean(attr(el, 'title'));
      node.label = ariaName || placeholder || alt || node.text;
    }
    const inline = isContents || String(cs.display || '').startsWith('inline');
    const pad = inline && tag !== 'br' ? '' : ' ';
    return { text: `${pad}${text}${pad}`, name: isAtHidden ? '' : `${pad}${ariaName || name}${pad}` };
  };

  if (!document.body) return out;
  const page = { id: 'page', parentId: null, role: null, name: '', label: '', text: '', visible: true };
  out.push(page);
  page.text = clean(walk(document.body, window, page.id, false).text);
  page.name = page.text;
  return out;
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

/**
 * @param options.page Drive this Playwright page. Its session (cookies, storage) is kept between runs
 *   unless `isolate: true`.
 * @param options.isolate Start every run without cookies or storage. Default: true for a browser this
 *   driver launches, false for an injected page or a CDP connection.
 */
export function createWebDriver(options = {}) {
  const injectedPage = options.page || null;
  const cdpUrl = options.cdpUrl || null;
  const launch = options.launchBrowser || launchChromium;
  const connectCdp = options.connectOverCDP || null;
  const defaultHeight = options.height ?? 900;
  const actionTimeout = { timeout: options.actionTimeoutMs ?? 10000 };
  const rootSelector = options.rootSelector;
  const { ignoreSelectors, idAttributes } = options;

  let browser = null;
  let page = injectedPage;
  let ownsBrowser = false;
  let isFreshPage = false;
  let viewport = { width: 1280, height: defaultHeight };
  let originalViewport; // of a page this driver does not own, restored on stop

  const capabilities = {
    platform: options.platform || (cdpUrl ? 'electron' : 'web'),
    supportsViewportResize: true,
    supportsHover: true,
    supportsTouchTap: true,
    geometryTier: 'tier2-full-layout',
    supportedAuditRules: [...TIER2_AUDIT_RULES],
  };

  /** `browser.newPage()` creates its own context, so the page shares no cookies or storage. */
  async function openFreshPage() {
    isFreshPage = true;
    return browser.newPage({ viewport });
  }

  async function clearSession(p) {
    await p.context().clearCookies();
    const origin = new URL(p.url()).origin;
    if (origin === 'null') return; // about:blank has no storage
    const cdp = await p.context().newCDPSession(p);
    try {
      await cdp.send('Storage.clearDataForOrigin', { origin, storageTypes: 'all' });
    } finally {
      await cdp.detach();
    }
    // sessionStorage belongs to the tab, which CDP does not clear.
    await p.evaluate(() => sessionStorage.clear());
  }

  async function isolateRun() {
    if (ownsBrowser && options.isolate !== false) {
      if (isFreshPage) return;
      const previous = page;
      page = await openFreshPage();
      await previous.close();
    } else if (!ownsBrowser && options.isolate === true) {
      await clearSession(page);
    }
  }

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
      page = pages[0] || (await browser.newPage({ viewport }));
      ownsBrowser = false; // never kill an attached Electron/Tauri process
      return page;
    }
    browser = await launch(options.launchOptions || {});
    ownsBrowser = true;
    try {
      page = await openFreshPage();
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

    /** The live Playwright page, for hooks that seed storage or stub routes. Changes between isolated runs. */
    get page() {
      return page;
    },

    async start() {
      await ensurePage();
    },

    async setViewport(width) {
      const p = await ensurePage();
      if (!ownsBrowser && originalViewport === undefined) originalViewport = p.viewportSize();
      viewport = { width, height: defaultHeight };
      await p.setViewportSize(viewport);
      await settleLayout(p);
    },

    async stop() {
      if (originalViewport && !page.isClosed()) {
        await page.setViewportSize(originalViewport);
        originalViewport = undefined;
      }
      if (ownsBrowser && browser && typeof browser.close === 'function') {
        await browser.close().catch(() => {});
      }
      if (ownsBrowser) {
        browser = null;
        page = null;
      }
    },

    async reset(entryUrl) {
      await ensurePage();
      await isolateRun();
      isFreshPage = false;
      const p = page;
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
            await loc.waitFor({ state: 'visible', ...actionTimeout });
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
            await loc.scrollIntoViewIfNeeded(actionTimeout);
          }
        } else {
          const dy = step.direction === 'up' ? -400 : step.direction === 'down' || !step.direction ? 400 : 0;
          const dx = step.direction === 'left' ? -300 : step.direction === 'right' ? 300 : 0;
          await p.evaluate(({ x, y }) => window.scrollBy(x, y), { x: dx, y: dy });
        }
        await settleLayout(p);
        return;
      }

      // `swipe left` without a target swipes the page.
      const loc = verb === 'swipe' && !step.target ? p.locator('html') : await resolveSemanticLocator(p, step.target, verb);
      if (!loc) throw new Error(`WebDriver cannot resolve target for verb "${verb}"`);

      if (verb === 'click') {
        await loc.click(actionTimeout);
      } else if (verb === 'double-click') {
        await loc.dblclick(actionTimeout);
      } else if (verb === 'tap') {
        if (typeof loc.tap === 'function') {
          try {
            await loc.tap(actionTimeout);
          } catch (err) {
            // A context without touch support rejects tap(); any other failure is real.
            if (!/touch/i.test(err?.message || '')) throw err;
            await loc.click(actionTimeout);
          }
        } else {
          await loc.click(actionTimeout);
        }
      } else if (verb === 'hover') {
        await loc.hover(actionTimeout);
      } else if (verb === 'fill') {
        await loc.fill(String(step.value ?? ''), actionTimeout);
      } else if (verb === 'clear') {
        if (typeof loc.clear === 'function') await loc.clear(actionTimeout);
        else await loc.fill('', actionTimeout);
      } else if (verb === 'select') {
        await loc.selectOption(String(step.value ?? ''), actionTimeout);
      } else if (verb === 'swipe') {
        const box = typeof loc.boundingBox === 'function' ? await loc.boundingBox(actionTimeout) : null;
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
        idAttributes,
      });
    },

    async screenshot(outPath) {
      const p = await ensurePage();
      await p.screenshot({ path: outPath, fullPage: false });
      return outPath;
    },
  };
}
