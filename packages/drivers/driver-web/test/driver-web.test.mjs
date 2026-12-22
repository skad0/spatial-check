import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { runStateflow } from '@spatial-check/stateflow';
import { captureSemanticTree, createWebDriver } from '../src/index.mjs';

function makeFakePlaywrightPage() {
  const events = [];
  let state = 'Idle';
  let currentVp = { width: 1280, height: 900 };
  let currentUrl = 'about:blank';

  const makeLocator = (desc, { count = 1, tapFails = false } = {}) => {
    const loc = {
      first: () => loc,
      count: async () => count,
      click: async () => {
        events.push({ action: 'click', desc });
        if (desc.includes('Actions')) state = 'MenuOpen';
        else if (desc.includes('Delete')) state = 'ConfirmDelete';
        else if (desc.includes('Cancel')) state = 'Idle';
      },
      dblclick: async () => events.push({ action: 'dblclick', desc }),
      tap: async () => {
        if (tapFails) throw new Error('The page does not support touch');
        events.push({ action: 'tap', desc });
      },
      hover: async () => events.push({ action: 'hover', desc }),
      fill: async (val) => events.push({ action: 'fill', desc, val }),
      clear: async () => events.push({ action: 'clear', desc }),
      selectOption: async (val) => events.push({ action: 'select', desc, val }),
      waitFor: async () => events.push({ action: 'waitFor', desc }),
      scrollIntoViewIfNeeded: async () => events.push({ action: 'scrollIntoView', desc }),
      boundingBox: async () => ({ x: 10, y: 10, width: 200, height: 80 }),
    };
    return loc;
  };

  const page = {
    events,
    isClosed: () => false,
    viewportSize: () => currentVp,
    setViewportSize: async (vp) => {
      currentVp = vp;
    },
    goto: async (url) => {
      currentUrl = url;
      state = 'Idle';
      events.push({ action: 'goto', url });
    },
    getByRole: (role, opts) => {
      const name = opts?.name || '';
      const valid =
        (role === 'button' && ['Actions', 'Pay now', 'Cancel', 'Confirm', 'TapBtn'].includes(name)) ||
        (role === 'menuitem' && ['Delete', 'Edit invoice'].includes(name)) ||
        (role === 'combobox' && name === 'Country');
      return makeLocator(`role:${role}:${name}`, { count: valid ? 1 : 0, tapFails: name === 'TapBtn' });
    },
    getByLabel: (text) => makeLocator(`label:${text}`, { count: text === 'Promo code' ? 1 : 0 }),
    getByPlaceholder: (text) => makeLocator(`placeholder:${text}`, { count: 0 }),
    getByText: (text) => makeLocator(`text:${text}`, { count: 1 }),
    getByTestId: (text) => makeLocator(`testid:${text}`, { count: 0 }),
    keyboard: {
      press: async (key) => {
        events.push({ action: 'press', key });
        if (key === 'Escape') state = 'Idle';
      },
    },
    mouse: {
      click: async (x, y) => {
        events.push({ action: 'mouse.click', x, y });
        if (x <= 5 && y <= 5) state = 'Idle';
      },
      move: async (x, y) => events.push({ action: 'mouse.move', x, y }),
      down: async () => events.push({ action: 'mouse.down' }),
      up: async () => events.push({ action: 'mouse.up' }),
    },
    screenshot: async ({ path: outPath }) => {
      events.push({ action: 'screenshot', outPath });
    },
    evaluate: async (fn, arg) => {
      if (fn === captureSemanticTree) {
        if (state === 'Idle') {
          return [
            { role: 'heading', name: 'Order summary', text: 'Order summary', visible: true },
            { role: 'button', name: 'Pay now', text: 'Pay now', visible: true },
          ];
        }
        if (state === 'MenuOpen') {
          return [
            { role: 'menu', name: 'Actions', text: '', visible: true },
            { role: 'menuitem', name: 'Edit invoice', text: 'Edit invoice', visible: true },
            { role: 'menuitem', name: 'Delete', text: 'Delete', visible: true },
          ];
        }
        return [
          { role: 'dialog', name: 'Delete invoice?', text: 'Delete invoice?', visible: true },
          { role: 'button', name: 'Confirm', text: 'Confirm', visible: true },
        ];
      }
      if (arg && typeof arg === 'object' && 'viewportWidthPx' in arg) {
        return {
          viewportId: arg.viewportId,
          viewportWidthPx: arg.viewportWidthPx,
          viewportHeightPx: arg.viewportHeightPx,
          url: currentUrl,
          nodes: [
            {
              id: '[data-testid="order-heading"]',
              parentId: 'main',
              tag: 'h1',
              role: 'heading',
              label: 'Order summary',
              rect: { x: 20, y: 20, w: 200, h: 32 },
              viewportRect: { x: 20, y: 20, w: 200, h: 32 },
              display: 'block',
              position: 'static',
              overflow: 'visible',
              overflowX: 'visible',
              overflowY: 'visible',
              scrollWidth: 200,
              clientWidth: 200,
              scrollHeight: 32,
              clientHeight: 32,
              isLeaf: true,
              isInteractive: false,
              isPopover: false,
              isFloating: false,
              ignored: false,
              peerGroup: null,
              gridRow: null,
              gridCol: null,
              gridRowTrackPx: null,
              textSnippet: 'Order summary',
            },
          ],
        };
      }
      if (arg && typeof arg === 'object' && 'x' in arg && 'y' in arg) {
        events.push({ action: 'scrollBy', x: arg.x, y: arg.y });
      }
      return undefined;
    },
  };
  return page;
}

describe('@spatial-check/driver-web — Playwright + CDP AppDriver', () => {
  it('captureSemanticTree is standalone (zero closures) and traverses Shadow DOM', () => {
    const shadowBtn = {
      nodeType: 1,
      tagName: 'BUTTON',
      childNodes: [{ nodeType: 3, nodeValue: 'Shadow Pay' }],
      getAttribute: () => null,
      getBoundingClientRect: () => ({ width: 100, height: 36 }),
      _cs: { display: 'inline-block', visibility: 'visible', opacity: '1' },
    };
    const host = {
      nodeType: 1,
      tagName: 'X-PAY',
      childNodes: [],
      shadowRoot: { childNodes: [shadowBtn] },
      getAttribute: () => null,
      getBoundingClientRect: () => ({ width: 200, height: 60 }),
      _cs: { display: 'block', visibility: 'visible', opacity: '1' },
    };
    const fakeDoc = { body: { nodeType: 1, tagName: 'BODY', childNodes: [host], getBoundingClientRect: () => ({ width: 800, height: 600 }), _cs: { display: 'block', visibility: 'visible', opacity: '1' } } };
    const fakeWin = { getComputedStyle: (el) => el._cs };
    const standalone = new Function('window', 'document', `return (${captureSemanticTree.toString()});`)(fakeWin, fakeDoc);
    const nodes = standalone();
    assert.ok(nodes.some((n) => n.role === 'button' && n.name === 'Shadow Pay'));
  });

  it('executes all semantic verbs, click outside, tap fallback, and connects to Electron via connectOverCDP', async () => {
    const page = makeFakePlaywrightPage();
    const driver = createWebDriver({ page });

    await driver.start();
    assert.equal(driver.capabilities.geometryTier, 'tier2-full-layout');

    await driver.perform({ verb: 'fill', target: { text: 'Promo code' }, value: 'SAVE20' });
    await driver.perform({ verb: 'select', target: { role: 'combobox', name: 'Country' }, value: 'CA' });
    await driver.perform({ verb: 'tap', target: { text: 'TapBtn' } }); // falls back to click on non-touch!
    await driver.perform({ verb: 'double-click', target: { text: 'Actions' } });
    await driver.perform({ verb: 'hover', target: { text: 'Actions' } });
    await driver.perform({ verb: 'swipe', direction: 'left', target: { text: 'Carousel' } });
    await driver.perform({ verb: 'scroll', direction: 'down' });
    await driver.perform({ verb: 'click', target: { kind: 'outside' } });
    await driver.perform({ verb: 'press', key: 'Escape' });
    await driver.perform({ verb: 'wait', target: { text: 'Order summary' } });

    assert.ok(page.events.some((e) => e.action === 'fill' && e.desc === 'label:Promo code' && e.val === 'SAVE20'));
    assert.ok(page.events.some((e) => e.action === 'click' && e.desc === 'role:button:TapBtn'));
    assert.ok(page.events.some((e) => e.action === 'dblclick'));
    assert.ok(page.events.some((e) => e.action === 'hover'));
    assert.ok(page.events.some((e) => e.action === 'mouse.down'));
    assert.ok(page.events.some((e) => e.action === 'scrollBy' && e.y === 400));
    assert.ok(page.events.some((e) => e.action === 'mouse.click' && e.x === 2));

    // Electron CDP attach mode does NOT close host browser on stop()
    let closedHost = false;
    const cdpDriver = createWebDriver({
      cdpUrl: 'http://127.0.0.1:9222',
      connectOverCDP: async () => ({
        contexts: () => [{ pages: () => [page] }],
        close: async () => {
          closedHost = true;
        },
      }),
    });
    assert.equal(cdpDriver.capabilities.platform, 'electron');
    await cdpDriver.start();
    await cdpDriver.stop();
    assert.equal(closedHost, false, 'Attached Electron CDP browser must not be killed on stop()');
  });

  it('integrates cleanly with runStateflow() over multi-state .ui spec', async () => {
    const page = makeFakePlaywrightPage();
    const driver = createWebDriver({ page });

    const spec = `
app Checkout @ 1280, 390
base "http://127.0.0.1:3000"
always: no overflow, no overlap, no clip, no popover-clip

state Idle (open "/checkout.html"):
  see "Order summary", button "Pay now"
  -> click|tap "Actions" => MenuOpen

state MenuOpen:
  see menu ["Edit invoice", "Delete"]
  keep: alignment
  -> press Escape | click outside => Idle
  -> click|tap "Delete" => ConfirmDelete

state ConfirmDelete:
  see dialog "Delete invoice?", button "Confirm"
  capture screenshot
  -> click|tap "Cancel" => Idle
`;

    const result = await runStateflow(spec, driver, { strategy: 'smart' });
    assert.equal(result.ok, true);
    assert.equal(result.platform, 'web');
    assert.equal(result.stats.coveredStates, 3);
    assert.equal(result.stats.coveredTransitions, 5);
    assert.equal(result.screenshotsCaptured, 2); // opt-in screenshot, once per viewport
    assert.deepEqual(result.runs.map((r) => [r.name, r.viewport]), [['smart-1@1280', 1280], ['smart-1@390', 390]]);
    assert.deepEqual(page.viewportSize(), { width: 1280, height: 900 }, 'an injected page gets its size back');
  });
});
