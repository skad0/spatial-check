import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';

import {
  audit,
  diff,
  formatCompactForAgent,
  formatReport,
  replayRecording,
  saveRecording,
} from '../src/index.mjs';
import { origamiPairToSnapshots } from '../../../examples/origami-adapter.mjs';

function makeNode(overrides = {}) {
  const rect = overrides.rect || { x: 0, y: 0, w: 100, h: 40 };
  return {
    id: overrides.id || 'node-1',
    parentId: 'parentId' in overrides ? overrides.parentId : 'root',
    tag: overrides.tag || 'div',
    role: overrides.role ?? null,
    label: overrides.label || overrides.id || 'node',
    rect,
    viewportRect: overrides.viewportRect || rect,
    display: overrides.display || 'block',
    position: overrides.position || 'static',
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
    textSnippet: overrides.textSnippet ?? '',
  };
}

function makeSnap(nodes, overrides = {}) {
  return {
    viewportId: overrides.viewportId || 'mobile-390',
    viewportWidthPx: overrides.viewportWidthPx ?? 390,
    viewportHeightPx: overrides.viewportHeightPx ?? 844,
    url: overrides.url || 'http://127.0.0.1/test',
    nodes,
  };
}

describe('audit() — single-state rules', () => {
  it('1. detects HORIZONTAL_OVERFLOW and ignores contained or ignored nodes', () => {
    const snap = makeSnap([
      makeNode({ id: 'hero-cta', rect: { x: 20, y: 40, w: 420, h: 48 } }),
      makeNode({ id: 'ignored-wide', rect: { x: 0, y: 100, w: 600, h: 40 }, ignored: true }),
      makeNode({ id: 'scroller', rect: { x: 0, y: 160, w: 390, h: 80 }, overflowX: 'auto', isLeaf: false }),
      makeNode({ id: 'slide', parentId: 'scroller', rect: { x: 320, y: 160, w: 200, h: 60 } }),
    ]);
    const report = audit([snap]);
    assert.equal(report.ok, false);
    assert.equal(report.mode, 'audit');
    assert.equal(report.findings.length, 1);
    assert.equal(report.findings[0].kind, 'HORIZONTAL_OVERFLOW');
    assert.equal(report.findings[0].nodeId, 'hero-cta');
    assert.equal(report.findings[0].metrics.overflowRightPx, 50);
  });

  it('2. detects UNINTENDED_OVERLAP between non-floating leaf siblings only', () => {
    const snap = makeSnap([
      makeNode({ id: 'title', parentId: 'hero', rect: { x: 20, y: 20, w: 200, h: 40 } }),
      makeNode({ id: 'subtitle', parentId: 'hero', rect: { x: 20, y: 45, w: 200, h: 30 } }),
      makeNode({ id: 'floating-badge', parentId: 'hero', rect: { x: 20, y: 20, w: 80, h: 24 }, isFloating: true }),
    ]);
    const report = audit([snap]);
    assert.equal(report.ok, false);
    assert.equal(report.findings.length, 1);
    assert.equal(report.findings[0].kind, 'UNINTENDED_OVERLAP');
    assert.equal(report.findings[0].nodeId, 'subtitle');
    assert.equal(report.findings[0].secondaryNodeId, 'title');
    assert.equal(report.findings[0].metrics.overlapYPx, 15);
  });

  it('2b. detects UNINTENDED_OVERLAP between non-leaf sibling containers while skipping inline wrappers', () => {
    const snap = makeSnap([
      makeNode({ id: 'card-1', parentId: 'cards', isLeaf: false, display: 'flex', rect: { x: 10, y: 10, w: 180, h: 120 } }),
      makeNode({ id: 'card-1-title', parentId: 'card-1', isLeaf: true, rect: { x: 20, y: 20, w: 140, h: 24 } }),
      makeNode({ id: 'card-2', parentId: 'cards', isLeaf: false, display: 'flex', rect: { x: 150, y: 20, w: 180, h: 120 } }),
      makeNode({ id: 'card-2-title', parentId: 'card-2', isLeaf: true, rect: { x: 160, y: 30, w: 140, h: 24 } }),
      // Inline non-leaf wrappers (e.g. wrapped spans) should NOT trigger container overlap
      makeNode({ id: 'span-a', parentId: 'para', isLeaf: false, display: 'inline', rect: { x: 10, y: 200, w: 200, h: 40 } }),
      makeNode({ id: 'span-b', parentId: 'para', isLeaf: false, display: 'inline', rect: { x: 100, y: 200, w: 200, h: 40 } }),
    ]);
    const report = audit([snap]);
    assert.equal(report.ok, false);
    const overlaps = report.findings.filter((f) => f.kind === 'UNINTENDED_OVERLAP');
    assert.equal(overlaps.length, 1);
    assert.equal(overlaps[0].nodeId, 'card-1');
    assert.equal(overlaps[0].secondaryNodeId, 'card-2');
    assert.equal(overlaps[0].metrics.overlapXPx, 40);
  });

  it('3. detects CONTAINER_CLIP via scroll overflow and via direct child overflow', () => {
    const snap = makeSnap([
      makeNode({
        id: 'clipped-box',
        rect: { x: 10, y: 10, w: 120, h: 30 },
        overflow: 'hidden',
        scrollWidth: 210,
        clientWidth: 120,
      }),
      makeNode({
        id: 'toolbar',
        rect: { x: 10, y: 60, w: 200, h: 44 },
        overflow: 'hidden',
        isLeaf: false,
      }),
      makeNode({
        id: 'publish-btn',
        parentId: 'toolbar',
        rect: { x: 170, y: 66, w: 90, h: 32 },
        isInteractive: true,
      }),
    ]);
    const report = audit([snap]);
    assert.equal(report.ok, false);
    const clips = report.findings.filter((f) => f.kind === 'CONTAINER_CLIP');
    assert.equal(clips.length, 2);
    assert.ok(clips.some((f) => f.nodeId === 'clipped-box' && f.metrics.reason === 'scroll-overflow'));
    assert.ok(clips.some((f) => f.nodeId === 'toolbar' && f.secondaryNodeId === 'publish-btn'));
  });

  it('4. detects POPOVER_CLIP by overflow:hidden ancestor and by viewport edge', () => {
    const snap = makeSnap([
      makeNode({
        id: 'card-hdr',
        rect: { x: 10, y: 10, w: 300, h: 48 },
        overflow: 'hidden',
        scrollHeight: 160,
        clientHeight: 48,
        isLeaf: false,
      }),
      makeNode({
        id: 'menu-1',
        parentId: 'card-hdr',
        rect: { x: 120, y: 44, w: 160, h: 120 },
        isPopover: true,
        isFloating: true,
      }),
      makeNode({
        id: 'tooltip-edge',
        parentId: null,
        rect: { x: 310, y: 200, w: 140, h: 36 },
        viewportRect: { x: 310, y: 200, w: 140, h: 36 },
        isPopover: true,
        isFloating: true,
      }),
    ]);
    const report = audit([snap]);
    assert.equal(report.ok, false);
    const popClips = report.findings.filter((f) => f.kind === 'POPOVER_CLIP');
    assert.equal(popClips.length, 2);
    assert.ok(popClips.some((f) => f.nodeId === 'menu-1' && f.secondaryNodeId === 'card-hdr'));
    assert.ok(popClips.some((f) => f.nodeId === 'tooltip-edge' && f.metrics.clippedBy === 'viewport'));
    // Ancestor card-hdr should not emit a redundant CONTAINER_CLIP when only its popover caused clipping
    assert.equal(report.findings.filter((f) => f.kind === 'CONTAINER_CLIP').length, 0);
  });

  it('5. detects GRID_ROW_CRUSH when item exceeds fixed pixel row track', () => {
    const snap = makeSnap([
      makeNode({
        id: 'grid-title',
        rect: { x: 20, y: 20, w: 260, h: 48 },
        scrollHeight: 96,
        clientHeight: 48,
        gridRow: 1,
        gridCol: 1,
        gridRowTrackPx: 48,
      }),
      makeNode({
        id: 'grid-ok',
        rect: { x: 20, y: 80, w: 260, h: 40 },
        scrollHeight: 40,
        clientHeight: 40,
        gridRow: 2,
        gridCol: 1,
        gridRowTrackPx: 40,
      }),
    ]);
    const report = audit([snap]);
    assert.equal(report.ok, false);
    assert.equal(report.findings.length, 1);
    assert.equal(report.findings[0].kind, 'GRID_ROW_CRUSH');
    assert.equal(report.findings[0].nodeId, 'grid-title');
    assert.equal(report.findings[0].metrics.excessPx, 48);
  });

  it('5b. exempts vertically scrollable grid cells (overflowY: auto|scroll) from GRID_ROW_CRUSH', () => {
    const snap = makeSnap([
      makeNode({
        id: 'scroll-pane',
        rect: { x: 20, y: 20, w: 260, h: 80 },
        overflowY: 'auto',
        scrollHeight: 320,
        clientHeight: 80,
        gridRow: 1,
        gridCol: 1,
        gridRowTrackPx: 80,
      }),
      makeNode({
        id: 'clamped-pane',
        rect: { x: 20, y: 120, w: 260, h: 80 },
        overflowY: 'hidden',
        scrollHeight: 140,
        clientHeight: 80,
        gridRow: 2,
        gridCol: 1,
        gridRowTrackPx: 80,
      }),
    ]);
    const report = audit([snap]);
    const crushes = report.findings.filter((f) => f.kind === 'GRID_ROW_CRUSH');
    assert.equal(crushes.length, 1);
    assert.equal(crushes[0].nodeId, 'clamped-pane');
  });

  it('6. detects PEER_ASYMMETRY in same horizontal band, ignoring stacked bands', () => {
    const snap = makeSnap(
      [
        makeNode({ id: 'card-a', parentId: 'grid', peerGroup: 'cards', rect: { x: 20, y: 20, w: 180, h: 120 } }),
        makeNode({ id: 'card-b', parentId: 'grid', peerGroup: 'cards', rect: { x: 220, y: 20, w: 180, h: 168 } }),
        // Separate stacked row with a taller card should NOT trigger asymmetry against row 1
        makeNode({ id: 'card-c', parentId: 'grid', peerGroup: 'cards', rect: { x: 20, y: 240, w: 180, h: 260 } }),
      ],
      { viewportId: 'desktop-1280', viewportWidthPx: 1280 },
    );
    const report = audit([snap]);
    assert.equal(report.ok, false);
    assert.equal(report.findings.length, 1);
    assert.equal(report.findings[0].kind, 'PEER_ASYMMETRY');
    assert.equal(report.findings[0].nodeId, 'card-b');
    assert.equal(report.findings[0].secondaryNodeId, 'card-a');
    assert.equal(report.findings[0].metrics.deltaPx, 48);
  });

  it('7 & 8. enforces opt-in TARGET_TOO_SMALL and FORBIDDEN_TEXT rules', () => {
    const snap = makeSnap([
      makeNode({ id: 'tiny-btn', rect: { x: 10, y: 10, w: 16, h: 16 }, isInteractive: true, textSnippet: 'x' }),
      makeNode({ id: 'leaked-label', rect: { x: 40, y: 10, w: 180, h: 28 }, textSnippet: 'Editing comp-hero-9a2' }),
    ]);

    // Default audit has opt-in rules disabled -> clean
    assert.equal(audit([snap]).ok, true);

    const strict = audit([snap], {
      minTargetPx: 24,
      forbiddenText: [/\bcomp-[a-z0-9-]+\b/i],
    });
    assert.equal(strict.ok, false);
    assert.deepEqual(
      strict.findings.map((f) => f.kind),
      ['FORBIDDEN_TEXT', 'TARGET_TOO_SMALL'],
    );
  });

  it('sorts findings deterministically regardless of node order', () => {
    const nodesA = [
      makeNode({ id: 'z-wide', rect: { x: 10, y: 10, w: 500, h: 30 } }),
      makeNode({ id: 'a-wide', rect: { x: 10, y: 60, w: 500, h: 30 } }),
    ];
    const r1 = audit([makeSnap(nodesA)]);
    const r2 = audit([makeSnap(nodesA.slice().reverse())]);
    assert.deepEqual(
      r1.findings.map((f) => f.nodeId),
      ['a-wide', 'z-wide'],
    );
    assert.deepEqual(r1.findings, r2.findings);
  });
});

describe('rule severity', () => {
  const wide = makeSnap([makeNode({ id: 'wide', rect: { x: 0, y: 0, w: 900, h: 40 } })]);
  const fits = makeSnap([makeNode({ id: 'wide', rect: { x: 0, y: 0, w: 300, h: 40 } })]);

  it('reports a warning without failing, in audit() and diff()', () => {
    const audited = audit([wide], { rules: { HORIZONTAL_OVERFLOW: 'warning' } });
    assert.deepEqual([audited.ok, audited.findings.map((f) => f.severity)], [true, ['warning']]);
    const compared = diff([fits], [wide], { rules: { BREAKPOINT_OVERFLOW: 'warning' } });
    assert.deepEqual([compared.ok, compared.findings.map((f) => f.severity)], [true, ['warning']]);
  });

  it('keeps the meaning of true, false, "error" and the array form', () => {
    for (const rules of [undefined, { HORIZONTAL_OVERFLOW: true }, { HORIZONTAL_OVERFLOW: 'error' }, ['HORIZONTAL_OVERFLOW'], { PEER_ASYMMETRY: 'warning' }]) {
      const report = audit([wide], { rules });
      assert.deepEqual([report.ok, report.findings.map((f) => f.severity)], [false, ['error']], JSON.stringify(rules));
    }
    assert.equal(audit([wide], { rules: { HORIZONTAL_OVERFLOW: false } }).findings.length, 0);
  });

  it('is applied when a recording is replayed', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'spatial-severity-'));
    try {
      const rules = { rules: { HORIZONTAL_OVERFLOW: 'warning', BREAKPOINT_OVERFLOW: 'warning' } }; // audit options
      saveRecording(dir, { rules, steps: [{ name: 'a', snapshots: [fits] }, { name: 'b', snapshots: [wide], diffFromPrev: true }, { name: 'c', snapshots: [fits] }, { name: 'd', snapshots: [wide], diffFromPrev: true, diffRules: ['BREAKPOINT_OVERFLOW'] }] });
      const result = replayRecording(dir);
      assert.deepEqual([result.ok, result.totalFindings], [true, 4]);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('is visible in terminal and compact output, errors first', () => {
    const nodes = [makeNode({ id: 'wide', rect: { x: 0, y: 0, w: 900, h: 40 } }), makeNode({ id: 'tiny', rect: { x: 0, y: 90, w: 9, h: 9 }, isInteractive: true })];
    const report = audit([makeSnap(nodes)], { minTargetPx: 24, rules: { HORIZONTAL_OVERFLOW: 'warning' } });
    assert.match(formatReport(report), /FAIL — 2 finding\(s\), 1 of them a warning[\s\S]*\nwarning +mobile-390 +HORIZONTAL_OVERFLOW/);
    const { findings } = JSON.parse(formatCompactForAgent(report, 1));
    assert.deepEqual(findings.map((f) => [f.k, f.sev]), [['TARGET_TOO_SMALL', undefined]]);
    assert.equal(JSON.parse(formatCompactForAgent(report)).findings[1].sev, 'warning');
  });
});

describe('diff() matches elements by identity, not position', () => {
  const box = (id, y, text, extra = {}) => ({
    id, parentId: '#app', tag: 'div', display: 'block', textSnippet: text, isLeaf: true,
    rect: { x: 0, y, w: 200, h: 20 }, ...extra,
  });
  const snap = (...nodes) => ({ viewportId: 'v', viewportWidthPx: 1280, viewportHeightPx: 800, nodes: [{ id: '#app', parentId: null, rect: { x: 0, y: 0, w: 1280, h: 800 } }, ...nodes] });
  const nth = (i) => `#app > div:nth-of-type(${i})`;
  const before = snap(box(nth(1), 0, 'A'), box(nth(2), 40, 'B'), box(nth(3), 80, 'C'));
  const kinds = (after) => diff(before, after).findings.map((f) => `${f.kind} ${f.nodeId} ${f.secondaryNodeId}`);

  it('ignores a prepended, inserted or removed sibling', () => {
    const banner = (i, y) => box(nth(i), y, 'banner', { rect: { x: 50, y, w: 90, h: 38 } });
    assert.deepEqual(kinds(snap(banner(1, 0), box(nth(2), 40, 'A'), box(nth(3), 80, 'B'), box(nth(4), 120, 'C'))), []);
    assert.deepEqual(kinds(snap(box(nth(1), 0, 'A'), banner(2, 40), box(nth(3), 80, 'B'), box(nth(4), 120, 'C'))), []);
    assert.deepEqual(kinds(snap(box(nth(1), 0, 'B'), box(nth(2), 40, 'C'))), []);
  });

  it('still reports a real regression among the shifted siblings, under their current ids', () => {
    const after = snap(box(nth(1), 0, 'banner'), box(nth(2), 40, 'A'), box(nth(3), 61, 'B'), box(nth(4), 101, 'C', { rect: { x: 30, y: 101, w: 200, h: 20 } }));
    assert.deepEqual(kinds(after), [
      `ALIGNMENT_DRIFT ${nth(2)} ${nth(4)}`,
      `ALIGNMENT_DRIFT ${nth(3)} ${nth(4)}`,
      `GAP_COLLAPSE ${nth(2)} ${nth(3)}`,
    ]);
  });

  it('keeps matching an element whose text changed, and rows that share a test id', () => {
    assert.deepEqual(kinds(snap(box(nth(1), 0, 'A'), box(nth(2), 21, 'B (edited)'), box(nth(3), 61, 'C'))), [`GAP_COLLAPSE ${nth(1)} ${nth(2)}`]);
    const row = '[data-testid="row"]';
    const rows = (...texts) => snap(...texts.map((t, i) => box(i === 0 ? row : `${row}#${i + 1}`, i * 40, t, t === 'new' ? { rect: { x: 60, y: i * 40, w: 50, h: 36 } } : {})));
    assert.deepEqual(diff(rows('A', 'B'), rows('new', 'A', 'B')).findings, []);
  });
});

describe('diff() — all 7 regression rules + VC-11 coincidental alignment filter', () => {
  it('detects NEW OVERLAP, GAP_COLLAPSE, ALIGNMENT_DRIFT, CONTAINER_CLIP, GRID_ROW_CRUSH, PEER_ASYMMETRY, BREAKPOINT_OVERFLOW', () => {
    const before = makeSnap(
      [
        // Pair for OVERLAP
        makeNode({ id: 'ov-a', parentId: 'sec-ov', rect: { x: 10, y: 10, w: 120, h: 30 } }),
        makeNode({ id: 'ov-b', parentId: 'sec-ov', rect: { x: 10, y: 50, w: 120, h: 30 } }),
        // Pair for GAP_COLLAPSE (horizontal gap 24px -> 2px)
        makeNode({ id: 'gap-a', parentId: 'sec-gap', rect: { x: 10, y: 100, w: 80, h: 32 } }),
        makeNode({ id: 'gap-b', parentId: 'sec-gap', rect: { x: 114, y: 100, w: 80, h: 32 } }),
        // Pair for ALIGNMENT_DRIFT (left-aligned at x=20, 16px vertical gap -> drifts by 14px)
        makeNode({ id: 'al-a', parentId: 'sec-al', rect: { x: 20, y: 160, w: 140, h: 28 } }),
        makeNode({ id: 'al-b', parentId: 'sec-al', rect: { x: 20, y: 204, w: 140, h: 28 } }),
        // CONTAINER_CLIP
        makeNode({ id: 'clip-box', rect: { x: 10, y: 260, w: 120, h: 32 }, overflow: 'hidden', scrollWidth: 120, clientWidth: 120 }),
        // GRID_ROW_CRUSH
        makeNode({ id: 'grid-cell', rect: { x: 10, y: 310, w: 200, h: 48 }, scrollHeight: 48, gridRowTrackPx: 48 }),
        // PEER_ASYMMETRY
        makeNode({ id: 'peer-1', parentId: 'sec-peer', peerGroup: 'cards', rect: { x: 10, y: 380, w: 140, h: 100 } }),
        makeNode({ id: 'peer-2', parentId: 'sec-peer', peerGroup: 'cards', rect: { x: 170, y: 380, w: 140, h: 100 } }),
        // BREAKPOINT_OVERFLOW
        makeNode({ id: 'cta', parentId: 'sec-cta', rect: { x: 20, y: 500, w: 280, h: 40 } }),
      ],
      { viewportId: 'mobile-390', viewportWidthPx: 390 },
    );

    const after = makeSnap(
      [
        makeNode({ id: 'ov-a', parentId: 'sec-ov', rect: { x: 10, y: 10, w: 120, h: 30 } }),
        makeNode({ id: 'ov-b', parentId: 'sec-ov', rect: { x: 10, y: 25, w: 120, h: 30 } }),
        makeNode({ id: 'gap-a', parentId: 'sec-gap', rect: { x: 10, y: 100, w: 80, h: 32 } }),
        makeNode({ id: 'gap-b', parentId: 'sec-gap', rect: { x: 92, y: 100, w: 80, h: 32 } }),
        makeNode({ id: 'al-a', parentId: 'sec-al', rect: { x: 20, y: 160, w: 140, h: 28 } }),
        makeNode({ id: 'al-b', parentId: 'sec-al', rect: { x: 34, y: 204, w: 140, h: 28 } }),
        makeNode({ id: 'clip-box', rect: { x: 10, y: 260, w: 120, h: 32 }, overflow: 'hidden', scrollWidth: 220, clientWidth: 120 }),
        makeNode({ id: 'grid-cell', rect: { x: 10, y: 310, w: 200, h: 48 }, scrollHeight: 92, gridRowTrackPx: 48 }),
        makeNode({ id: 'peer-1', parentId: 'sec-peer', peerGroup: 'cards', rect: { x: 10, y: 380, w: 140, h: 100 } }),
        makeNode({ id: 'peer-2', parentId: 'sec-peer', peerGroup: 'cards', rect: { x: 170, y: 380, w: 140, h: 148 } }),
        makeNode({ id: 'cta', parentId: 'sec-cta', rect: { x: 20, y: 500, w: 460, h: 40 } }),
      ],
      { viewportId: 'mobile-390', viewportWidthPx: 390 },
    );

    const report = diff([before], [after]);
    assert.equal(report.ok, false);
    assert.equal(report.mode, 'diff');
    const kinds = new Set(report.findings.map((f) => f.kind));
    for (const expected of [
      'OVERLAP',
      'GAP_COLLAPSE',
      'ALIGNMENT_DRIFT',
      'CONTAINER_CLIP',
      'GRID_ROW_CRUSH',
      'PEER_ASYMMETRY',
      'BREAKPOINT_OVERFLOW',
    ]) {
      assert.ok(kinds.has(expected), `Expected diff to detect ${expected}, got: ${[...kinds].join(', ')}`);
    }
  });

  it('VC-11 negative case: coincidental cross-section & far-apart alignments produce 0 ALIGNMENT_DRIFT', () => {
    const before = makeSnap(
      [
        makeNode({ id: 'header-logo', parentId: 'header', rect: { x: 48, y: 16, w: 120, h: 28 } }),
        makeNode({ id: 'footer-copy', parentId: 'footer', rect: { x: 48, y: 700, w: 180, h: 24 } }),
        // Same parent, but 200px apart (> 64px alignMaxDistPx)
        makeNode({ id: 'top-item', parentId: 'main', rect: { x: 48, y: 80, w: 140, h: 28 } }),
        makeNode({ id: 'far-item', parentId: 'main', rect: { x: 48, y: 320, w: 140, h: 28 } }),
      ],
      { viewportId: 'desktop-1280', viewportWidthPx: 1280 },
    );

    const after = makeSnap(
      [
        makeNode({ id: 'header-logo', parentId: 'header', rect: { x: 84, y: 16, w: 120, h: 28 } }),
        makeNode({ id: 'footer-copy', parentId: 'footer', rect: { x: 48, y: 700, w: 180, h: 24 } }),
        makeNode({ id: 'top-item', parentId: 'main', rect: { x: 72, y: 80, w: 140, h: 28 } }),
        makeNode({ id: 'far-item', parentId: 'main', rect: { x: 48, y: 320, w: 140, h: 28 } }),
      ],
      { viewportId: 'desktop-1280', viewportWidthPx: 1280 },
    );

    const report = diff([before], [after]);
    assert.equal(report.ok, true);
    assert.equal(report.findings.length, 0);
  });

  it('detects worsened pre-existing CONTAINER_CLIP, GRID_ROW_CRUSH, PEER_ASYMMETRY, BREAKPOINT_OVERFLOW, and non-leaf OVERLAP', () => {
    const before = makeSnap(
      [
        makeNode({ id: 'card-a', parentId: 'deck', isLeaf: false, display: 'block', rect: { x: 10, y: 10, w: 150, h: 80 } }),
        makeNode({ id: 'card-b', parentId: 'deck', isLeaf: false, display: 'block', rect: { x: 180, y: 10, w: 150, h: 80 } }),
        makeNode({ id: 'clip-box', rect: { x: 10, y: 120, w: 120, h: 32 }, overflow: 'hidden', scrollWidth: 140, clientWidth: 120 }),
        makeNode({ id: 'grid-cell', rect: { x: 10, y: 170, w: 200, h: 48 }, scrollHeight: 60, gridRowTrackPx: 48 }),
        makeNode({ id: 'peer-1', parentId: 'peers', peerGroup: 'cards', rect: { x: 10, y: 240, w: 140, h: 100 } }),
        makeNode({ id: 'peer-2', parentId: 'peers', peerGroup: 'cards', rect: { x: 170, y: 240, w: 140, h: 112 } }),
        makeNode({ id: 'wide-btn', rect: { x: 20, y: 380, w: 390, h: 40 } }), // already overflows by 20px
      ],
      { viewportId: 'mobile-390', viewportWidthPx: 390 },
    );

    // Same defects unchanged (or within <3px noise) -> 0 regressions
    const unchanged = diff([before], [structuredClone(before)]);
    assert.equal(unchanged.ok, true, `Unchanged pre-existing defects should pass, got: ${JSON.stringify(unchanged.findings)}`);

    const afterWorse = makeSnap(
      [
        makeNode({ id: 'card-a', parentId: 'deck', isLeaf: false, display: 'block', rect: { x: 10, y: 10, w: 200, h: 80 } }),
        makeNode({ id: 'card-b', parentId: 'deck', isLeaf: false, display: 'block', rect: { x: 180, y: 10, w: 150, h: 80 } }),
        makeNode({ id: 'clip-box', rect: { x: 10, y: 120, w: 120, h: 32 }, overflow: 'hidden', scrollWidth: 180, clientWidth: 120 }),
        makeNode({ id: 'grid-cell', rect: { x: 10, y: 170, w: 200, h: 48 }, scrollHeight: 90, gridRowTrackPx: 48 }),
        makeNode({ id: 'peer-1', parentId: 'peers', peerGroup: 'cards', rect: { x: 10, y: 240, w: 140, h: 100 } }),
        makeNode({ id: 'peer-2', parentId: 'peers', peerGroup: 'cards', rect: { x: 170, y: 240, w: 140, h: 140 } }),
        makeNode({ id: 'wide-btn', rect: { x: 20, y: 380, w: 430, h: 40 } }), // overflow grew from 20px -> 60px
      ],
      { viewportId: 'mobile-390', viewportWidthPx: 390 },
    );

    const worse = diff([before], [afterWorse]);
    assert.equal(worse.ok, false);
    const kinds = new Set(worse.findings.map((f) => f.kind));
    for (const expected of ['OVERLAP', 'CONTAINER_CLIP', 'GRID_ROW_CRUSH', 'PEER_ASYMMETRY', 'BREAKPOINT_OVERFLOW']) {
      assert.ok(kinds.has(expected), `Expected worsened ${expected}, got: ${[...kinds].join(', ')}`);
    }
  });
});

describe('saveRecording() / replayRecording() & formatters & Origami adapter', () => {
  it('saves SHA-256 content-addressed blobs, replays cleanly, and rejects tampering / traversal / symlinks', () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'spatial-check-rec-'));
    try {
      const snapClean = makeSnap([makeNode({ id: 'ok', rect: { x: 10, y: 10, w: 200, h: 40 } })]);
      const snapBroken = makeSnap([makeNode({ id: 'wide', rect: { x: 10, y: 10, w: 500, h: 40 } })]);

      const saved = saveRecording(tmpDir, {
        name: 'checkout-journey',
        steps: [
          { name: 'idle', snapshots: [snapClean] },
          { name: 'expanded', snapshots: [snapBroken], diffFromPrev: true },
        ],
      });
      assert.equal(saved.blobCount, 2);
      assert.equal(saved.stepCount, 2);

      const replayed = replayRecording(tmpDir);
      assert.equal(replayed.ok, false);
      assert.equal(replayed.verifiedBlobs, 2);
      assert.equal(replayed.steps[0].ok, true);
      assert.equal(replayed.steps[1].ok, false);
      assert.equal(replayed.steps[1].audit.findings[0].kind, 'HORIZONTAL_OVERFLOW');
      assert.equal(replayed.steps[1].diff.findings[0].kind, 'BREAKPOINT_OVERFLOW');

      // Tamper test
      const manifestPath = path.join(tmpDir, 'journey.json');
      const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
      const firstHash = manifest.steps[0].snapshotHashes[0];
      const blobPath = path.join(tmpDir, 'blobs', `${firstHash}.json`);
      const original = fs.readFileSync(blobPath, 'utf8');
      fs.writeFileSync(blobPath, original + ' ', 'utf8');
      assert.throws(() => replayRecording(tmpDir), /SHA-256 mismatch/);
      fs.writeFileSync(blobPath, original, 'utf8');

      // Path traversal rejection in manifest
      const badManifest = structuredClone(manifest);
      badManifest.steps[0].snapshotHashes[0] = '../journey';
      fs.writeFileSync(manifestPath, JSON.stringify(badManifest), 'utf8');
      assert.throws(() => replayRecording(tmpDir), /Invalid SHA-256 blob hash/);

      // Symlink rejection
      const linkDir = path.join(tmpDir, 'symlink-rec');
      fs.symlinkSync(tmpDir, linkDir);
      assert.throws(() => replayRecording(linkDir), /Symlink rejected/);
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('formatReport & formatCompactForAgent produce readable table and compact agent payload', () => {
    const snap = makeSnap([makeNode({ id: '[data-testid="wide-cta"]', rect: { x: 24, y: 80, w: 520, h: 48 } })]);
    const report = audit([snap]);
    const table = formatReport(report);
    assert.match(table, /spatial-check \[audit\] FAIL/);
    assert.match(table, /HORIZONTAL_OVERFLOW/);

    const compact = formatCompactForAgent(report);
    const parsed = JSON.parse(compact);
    assert.equal(parsed.ok, false);
    assert.equal(parsed.total, 1);
    assert.equal(parsed.findings[0].k, 'HORIZONTAL_OVERFLOW');
    assert.ok(compact.length < 400, `Compact agent payload should stay ultra-short, got ${compact.length} chars`);
  });

  it('examples/origami-adapter.mjs converts Origami SpatialSnapshotPair cleanly', () => {
    const pair = {
      desktop: {
        breakpoint: 'desktop',
        viewportWidthPx: 1280,
        nodes: [
          {
            compId: 'comp-hero',
            parentCompId: null,
            componentType: 'Section',
            rect: { x: 0, y: 0, w: 1280, h: 400 },
            overflow: { xPx: 0, yPx: 0, clippedByContainer: false },
            text: null,
            gridCell: null,
          },
          {
            compId: 'comp-btn',
            parentCompId: 'comp-hero',
            componentType: 'Button',
            rect: { x: 40, y: 120, w: 200, h: 44 },
            overflow: { xPx: 0, yPx: 0, clippedByContainer: false },
            text: { lineCount: 1, fontSizePx: 16 },
            gridCell: null,
          },
        ],
      },
      mobile: {
        breakpoint: 'mobile',
        viewportWidthPx: 390,
        nodes: [
          {
            compId: 'comp-btn',
            parentCompId: 'comp-hero',
            componentType: 'Button',
            rect: { x: 20, y: 120, w: 460, h: 44 },
            overflow: { xPx: 0, yPx: 0, clippedByContainer: false },
            text: { lineCount: 1, fontSizePx: 16 },
            gridCell: null,
          },
        ],
      },
    };
    const snaps = origamiPairToSnapshots(pair);
    assert.equal(snaps.length, 2);
    const report = audit(snaps);
    assert.equal(report.ok, false);
    assert.equal(report.findings.length, 1);
    assert.equal(report.findings[0].viewportId, 'mobile');
    assert.equal(report.findings[0].kind, 'HORIZONTAL_OVERFLOW');
  });
});
