import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { audit, captureDomSnapshot } from '../src/index.mjs';

function makeEl({
  tag = 'div',
  id = '',
  attrs = {},
  rect = { left: 0, top: 0, width: 100, height: 40 },
  style = {},
  computed = {},
  children = [],
  shadowChildren = null,
  text = '',
  scrollWidth = null,
  clientWidth = null,
  scrollHeight = null,
  clientHeight = null,
  iframeDoc = null,
  iframeWin = null,
  crossOriginIframe = false,
} = {}) {
  const el = {
    nodeType: 1,
    tagName: tag.toUpperCase(),
    id,
    className: attrs.class || '',
    style,
    children,
    childNodes: text ? [{ nodeType: 3, nodeValue: text }] : [],
    innerText: text,
    textContent: text,
    previousElementSibling: null,
    scrollWidth: scrollWidth ?? rect.width,
    clientWidth: clientWidth ?? rect.width,
    scrollHeight: scrollHeight ?? rect.height,
    clientHeight: clientHeight ?? rect.height,
    _computed: {
      display: 'block',
      position: 'static',
      visibility: 'visible',
      opacity: '1',
      overflow: 'visible',
      overflowX: 'visible',
      overflowY: 'visible',
      borderLeftWidth: '0px',
      borderTopWidth: '0px',
      paddingLeft: '0px',
      paddingTop: '0px',
      ...computed,
    },
    getBoundingClientRect() {
      return {
        left: rect.left,
        top: rect.top,
        width: rect.width,
        height: rect.height,
        right: rect.left + rect.width,
        bottom: rect.top + rect.height,
      };
    },
    getAttribute(name) {
      return name in attrs ? attrs[name] : null;
    },
    hasAttribute(name) {
      return name in attrs;
    },
    closest() {
      return null;
    },
    matches(sel) {
      if (sel.includes('[data-spatial-popover]') && 'data-spatial-popover' in attrs) return true;
      if (sel.includes('button') && tag.toLowerCase() === 'button') return true;
      if (sel === '.hero-grid' && (attrs.class || '').includes('hero-grid')) return true;
      return false;
    },
  };

  for (let i = 1; i < children.length; i++) {
    children[i].previousElementSibling = children[i - 1];
  }
  if (shadowChildren) {
    for (let i = 1; i < shadowChildren.length; i++) {
      shadowChildren[i].previousElementSibling = shadowChildren[i - 1];
    }
    el.shadowRoot = { children: shadowChildren };
  }
  if (crossOriginIframe) {
    Object.defineProperty(el, 'contentDocument', {
      get() {
        throw new Error('SecurityError: blocked cross-origin frame');
      },
    });
  } else if (iframeDoc) {
    el.contentDocument = iframeDoc;
    el.contentWindow = iframeWin;
  }
  return el;
}

function runProbeInFakeDom({ bodyChildren, styleSheets = [], width = 390, height = 844, scrollX = 0, scrollY = 0 }, opts = {}) {
  const body = makeEl({ tag: 'body', rect: { left: 0, top: 0, width, height }, children: bodyChildren });
  const fakeDoc = {
    body,
    styleSheets,
    querySelector: () => null,
  };
  const fakeWin = {
    innerWidth: width,
    innerHeight: height,
    scrollX,
    scrollY,
    location: { href: 'http://localhost/probe-test' },
    document: fakeDoc,
    getComputedStyle: (el) => el._computed,
  };

  // Serialize & re-instantiate captureDomSnapshot to PROVE zero external closure dependencies!
  const standalone = new Function('window', 'document', `return (${captureDomSnapshot.toString()});`)(fakeWin, fakeDoc);
  return standalone(opts);
}

describe('captureDomSnapshot() — Shadow DOM, iframes, full-text forbidden & grid tracks', () => {
  it('traverses open shadowRoot children and catches overflow & overlap inside Shadow DOM', () => {
    const shadowTitle = makeEl({
      tag: 'h2',
      attrs: { 'data-testid': 'shadow-title' },
      rect: { left: 16, top: 20, width: 200, height: 40 },
      text: 'Shadow Card',
    });
    const shadowSub = makeEl({
      tag: 'p',
      attrs: { 'data-testid': 'shadow-sub' },
      rect: { left: 16, top: 44, width: 460, height: 30 }, // overlaps shadowTitle AND overflows 390px
      text: 'Overlapping and overflowing inside shadow root',
    });
    const host = makeEl({
      tag: 'x-card',
      attrs: { 'data-testid': 'card-host' },
      rect: { left: 0, top: 0, width: 390, height: 120 },
      shadowChildren: [shadowTitle, shadowSub],
    });

    const snap = runProbeInFakeDom({ bodyChildren: [host], width: 390, height: 844 });
    const hostNode = snap.nodes.find((n) => n.id === '[data-testid="card-host"]');
    assert.ok(hostNode, 'shadow host should be captured');
    assert.equal(hostNode.isLeaf, false, 'shadow host with shadow children is not a leaf');

    const report = audit([snap]);
    assert.equal(report.ok, false);
    assert.ok(report.findings.some((f) => f.kind === 'UNINTENDED_OVERLAP' && f.nodeId === '[data-testid="shadow-sub"]'));
    assert.ok(report.findings.some((f) => f.kind === 'HORIZONTAL_OVERFLOW' && f.nodeId === '[data-testid="shadow-sub"]'));
  });

  it('traverses same-origin iframe with translated coordinates and safely skips cross-origin iframes', () => {
    const innerBtn = makeEl({
      tag: 'button',
      attrs: { 'data-testid': 'iframe-cta' },
      rect: { left: 300, top: 10, width: 120, height: 40 }, // + iframe left 40 + border 2 = 342 -> right 462 > 390!
      text: 'Checkout',
    });
    const iBody = makeEl({ tag: 'body', rect: { left: 0, top: 0, width: 350, height: 200 }, children: [innerBtn] });
    const iDoc = { body: iBody, styleSheets: [] };
    const iWin = { document: iDoc, getComputedStyle: (el) => el._computed };

    const sameOriginFrame = makeEl({
      tag: 'iframe',
      attrs: { 'data-testid': 'embed-frame' },
      rect: { left: 40, top: 100, width: 350, height: 200 },
      computed: { borderLeftWidth: '2px', borderTopWidth: '4px', paddingLeft: '0px', paddingTop: '0px' },
      iframeDoc: iDoc,
      iframeWin: iWin,
    });
    const crossOriginFrame = makeEl({
      tag: 'iframe',
      attrs: { 'data-testid': 'third-party-frame' },
      rect: { left: 0, top: 320, width: 350, height: 100 },
      crossOriginIframe: true,
    });

    const snap = runProbeInFakeDom({ bodyChildren: [sameOriginFrame, crossOriginFrame], width: 390, height: 844, scrollY: 50 });
    const cta = snap.nodes.find((n) => n.id === '[data-testid="iframe-cta"]');
    assert.ok(cta, 'iframe child should be captured');
    assert.equal(cta.viewportRect.x, 342);
    assert.equal(cta.viewportRect.y, 114);
    assert.equal(cta.rect.y, 164); // 114 + scrollY(50)

    const report = audit([snap]);
    assert.ok(report.findings.some((f) => f.kind === 'HORIZONTAL_OVERFLOW' && f.nodeId === '[data-testid="iframe-cta"]'));
  });

  it('captures >80-char text and preserves forbidden matches even past maxTextLength', () => {
    const longMid = 'A'.repeat(200) + ' leaked comp-secret-42 ' + 'B'.repeat(40);
    const huge = 'X'.repeat(800) + ' {{RAW_TOKEN}} ' + 'Y'.repeat(100);

    const p1 = makeEl({ tag: 'p', attrs: { 'data-testid': 'para-mid' }, rect: { left: 10, top: 10, width: 300, height: 60 }, text: longMid });
    const p2 = makeEl({ tag: 'p', attrs: { 'data-testid': 'para-huge' }, rect: { left: 10, top: 90, width: 300, height: 80 }, text: huge });

    const snap = runProbeInFakeDom(
      { bodyChildren: [p1, p2], width: 390, height: 844 },
      { forbiddenText: ['\\{\\{[A-Z_]+\\}\\}'] },
    );

    const report = audit([snap], { forbiddenText: [/\bcomp-[a-z0-9-]+\b/, /\{\{[A-Z_]+\}\}/] });
    const forbidden = report.findings.filter((f) => f.kind === 'FORBIDDEN_TEXT');
    assert.equal(forbidden.length, 2);
    assert.ok(forbidden.some((f) => f.nodeId === '[data-testid="para-mid"]'));
    assert.ok(forbidden.some((f) => f.nodeId === '[data-testid="para-huge"]'));
  });

  it('distinguishes explicit fixed-px CSS grid row tracks from auto tracks', () => {
    const row1 = makeEl({
      tag: 'h2',
      attrs: { 'data-testid': 'fixed-row-heading' },
      rect: { left: 0, top: 0, width: 280, height: 48 },
      scrollHeight: 110,
      computed: { gridRowStart: '1', gridRowEnd: 'auto' },
      text: 'Crushed heading',
    });
    const row2 = makeEl({
      tag: 'p',
      attrs: { 'data-testid': 'auto-row-copy' },
      rect: { left: 0, top: 64, width: 280, height: 40 },
      scrollHeight: 90, // overflows box, but row track is authored as `auto`!
      computed: { gridRowStart: '2', gridRowEnd: 'auto' },
      text: 'Auto row copy',
    });
    const grid = makeEl({
      tag: 'section',
      attrs: { class: 'hero-grid', 'data-testid': 'hero-grid' },
      rect: { left: 0, top: 0, width: 280, height: 120 },
      computed: {
        display: 'grid',
        gridTemplateRows: '48px 40px', // Browser-resolved px tracks
        gridTemplateColumns: '280px',
        rowGap: '16px',
      },
      children: [row1, row2],
    });

    const styleSheets = [
      {
        cssRules: [{ selectorText: '.hero-grid', style: { gridTemplateRows: '48px auto' } }],
      },
    ];

    const snap = runProbeInFakeDom({ bodyChildren: [grid], styleSheets, width: 1280, height: 800 });
    const n1 = snap.nodes.find((n) => n.id === '[data-testid="fixed-row-heading"]');
    const n2 = snap.nodes.find((n) => n.id === '[data-testid="auto-row-copy"]');
    assert.equal(n1.gridRowTrackPx, 48);
    assert.equal(n2.gridRowTrackPx, null, 'auto row track must not be treated as a fixed px track');

    const report = audit([snap]);
    const crushes = report.findings.filter((f) => f.kind === 'GRID_ROW_CRUSH');
    assert.equal(crushes.length, 1);
    assert.equal(crushes[0].nodeId, '[data-testid="fixed-row-heading"]');
  });
});
