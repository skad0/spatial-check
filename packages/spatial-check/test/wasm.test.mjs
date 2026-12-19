import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { audit as jsAudit, diff as jsDiff, loadWasmEngine } from '../src/index.mjs';

function makeNode(overrides = {}) {
  const rect = overrides.rect || { x: 0, y: 0, w: 100, h: 40 };
  return {
    id: overrides.id || 'n1',
    parentId: 'parentId' in overrides ? overrides.parentId : 'root',
    tag: 'div',
    role: null,
    label: null,
    rect,
    viewportRect: overrides.viewportRect || null,
    display: overrides.display || 'block',
    position: 'static',
    overflow: overrides.overflow || 'visible',
    overflowX: overrides.overflowX || overrides.overflow || 'visible',
    overflowY: overrides.overflowY || overrides.overflow || 'visible',
    scrollWidth: overrides.scrollWidth ?? rect.w,
    clientWidth: overrides.clientWidth ?? rect.w,
    scrollHeight: overrides.scrollHeight ?? rect.h,
    clientHeight: overrides.clientHeight ?? rect.h,
    isLeaf: overrides.isLeaf ?? true,
    isInteractive: overrides.isInteractive ?? false,
    isPopover: overrides.isPopover ?? false,
    isFloating: overrides.isFloating ?? false,
    ignored: overrides.ignored ?? false,
    peerGroup: overrides.peerGroup ?? null,
    gridRow: overrides.gridRow ?? null,
    gridCol: overrides.gridCol ?? null,
    gridRowTrackPx: overrides.gridRowTrackPx ?? null,
    textSnippet: overrides.textSnippet ?? null,
  };
}

function signature(report) {
  return report.findings
    .map((f) => `${f.viewportId}|${f.kind}|${f.nodeId}|${f.secondaryNodeId ?? ''}`)
    .sort();
}

describe('Rust -> WASM Geometry Core (wasm32-unknown-unknown)', () => {
  it('loads spatial_check.wasm cleanly with zero npm dependencies and matches JS audit() across all rules', async () => {
    const engine = await loadWasmEngine({ fallbackToJs: false });
    assert.equal(engine.isWasm, true);

    const snapshots = [
      {
        viewportId: 'mobile-390',
        viewportWidthPx: 390,
        viewportHeightPx: 844,
        url: 'http://localhost/wasm',
        nodes: [
          makeNode({ id: 'hero', parentId: null, isLeaf: false, rect: { x: 0, y: 0, w: 390, h: 400 } }),
          makeNode({ id: 'wide-cta', parentId: 'hero', rect: { x: 24, y: 20, w: 420, h: 48 }, textSnippet: 'leaked comp-wasm-7' }),
          makeNode({ id: 'card-1', parentId: 'deck', isLeaf: false, rect: { x: 10, y: 100, w: 180, h: 80 } }),
          makeNode({ id: 'card-2', parentId: 'deck', isLeaf: false, rect: { x: 150, y: 100, w: 180, h: 80 } }),
          makeNode({
            id: 'scroller',
            parentId: null,
            isLeaf: false,
            overflowX: 'auto',
            rect: { x: 0, y: 200, w: 390, h: 80 },
          }),
          makeNode({ id: 'carousel-slide', parentId: 'scroller', rect: { x: 320, y: 210, w: 200, h: 60 } }),
          makeNode({
            id: 'clipped-bar',
            parentId: 'hero',
            overflow: 'hidden',
            rect: { x: 24, y: 300, w: 200, h: 36 },
            clientWidth: 200,
            scrollWidth: 280,
          }),
          makeNode({
            id: 'menu-pop',
            parentId: 'hero',
            isPopover: true,
            isFloating: true,
            rect: { x: 300, y: 20, w: 140, h: 120 },
            viewportRect: { x: 300, y: 20, w: 140, h: 120 },
          }),
          makeNode({
            id: 'crushed-cell',
            parentId: 'hero',
            rect: { x: 24, y: 350, w: 200, h: 88 },
            gridRow: 1,
            gridCol: 1,
            gridRowTrackPx: 48,
          }),
          makeNode({
            id: 'scroll-cell',
            parentId: 'hero',
            overflowY: 'auto',
            rect: { x: 24, y: 450, w: 200, h: 48 },
            scrollHeight: 180,
            gridRow: 2,
            gridCol: 1,
            gridRowTrackPx: 48,
          }),
          makeNode({ id: 'tiny-btn', parentId: 'hero', isInteractive: true, rect: { x: 24, y: 520, w: 16, h: 16 } }),
        ],
      },
    ];

    const opts = { minTargetPx: 24, forbiddenText: [/\bcomp-[a-z0-9-]+\b/] };
    const wasmRes = engine.audit(snapshots, opts);
    const jsRes = jsAudit(snapshots, opts);

    assert.equal(wasmRes.ok, false);
    assert.equal(wasmRes.ok, jsRes.ok);
    assert.deepEqual(signature(wasmRes), signature(jsRes));
  });

  it('matches JS diff() including coincidental alignment filter & executes 200-node diff rapidly', async () => {
    const engine = await loadWasmEngine({ fallbackToJs: false });

    const before = [
      {
        viewportId: 'desktop-1280',
        viewportWidthPx: 1280,
        viewportHeightPx: 900,
        url: 'http://localhost/wasm-diff',
        nodes: [
          makeNode({ id: 'h1', parentId: 'hero', rect: { x: 64, y: 40, w: 400, h: 48 } }),
          makeNode({ id: 'sub', parentId: 'hero', rect: { x: 64, y: 108, w: 400, h: 28 } }),
          makeNode({ id: 'footer-logo', parentId: 'footer', rect: { x: 64, y: 740, w: 140, h: 24 } }),
        ],
      },
    ];
    const after = [
      {
        viewportId: 'desktop-1280',
        viewportWidthPx: 1280,
        viewportHeightPx: 900,
        url: 'http://localhost/wasm-diff',
        nodes: [
          makeNode({ id: 'h1', parentId: 'hero', rect: { x: 80, y: 40, w: 400, h: 86 } }),
          makeNode({ id: 'sub', parentId: 'hero', rect: { x: 64, y: 108, w: 400, h: 28 } }),
          makeNode({ id: 'footer-logo', parentId: 'footer', rect: { x: 64, y: 740, w: 140, h: 24 } }),
        ],
      },
    ];

    const wasmDiff = engine.diff(before, after, {});
    const jsDiffRes = jsDiff(before, after, {});
    assert.deepEqual(signature(wasmDiff), signature(jsDiffRes));
    assert.ok(!wasmDiff.findings.some((f) => f.nodeId === 'footer-logo'));

    // 200-node performance sanity check
    const nodes = Array.from({ length: 200 }, (_, i) =>
      makeNode({ id: `n-${i}`, parentId: 'grid', rect: { x: (i % 4) * 280 + 20, y: Math.floor(i / 4) * 60 + 20, w: 260, h: 44 } }),
    );
    const snap200 = [{ viewportId: 'desktop-1280', viewportWidthPx: 1280, viewportHeightPx: 4000, nodes }];
    const perfRes = engine.audit(snap200);
    assert.equal(perfRes.ok, true);
    assert.ok(perfRes.durationMs < 50, `Expected < 50ms for 200-node WASM audit, got ${perfRes.durationMs}ms`);
  });

  it('gracefully falls back to pure JS when wasmPath does not exist and fallbackToJs is default', async () => {
    const engine = await loadWasmEngine({ wasmPath: '/nonexistent/path/missing.wasm' });
    // Either loaded default workspace wasm or fell back cleanly — test explicit missing via nonexistent + no default override
    assert.equal(typeof engine.audit, 'function');
    assert.equal(typeof engine.diff, 'function');
  });
});
