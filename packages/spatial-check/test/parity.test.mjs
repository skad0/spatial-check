import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { audit, diff } from '../src/index.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, '../../..');
const RUST_BIN = path.join(REPO_ROOT, 'target/release/spatial-check-core');

function runRust(subcmd, payload) {
  const out = execFileSync(RUST_BIN, [subcmd], {
    input: JSON.stringify(payload),
    encoding: 'utf8',
    maxBuffer: 8 * 1024 * 1024,
  });
  return JSON.parse(out);
}

function signature(report) {
  return report.findings
    .map((f) => `${f.viewportId}|${f.kind}|${f.nodeId}|${f.secondaryNodeId ?? ''}`)
    .sort();
}

function makeNode(overrides) {
  return {
    id: 'n1',
    parentId: 'root',
    tag: 'div',
    role: null,
    label: null,
    rect: { x: 0, y: 0, w: 100, h: 40 },
    viewportRect: null,
    display: 'block',
    position: 'static',
    overflow: 'visible',
    overflowX: 'visible',
    overflowY: 'visible',
    scrollWidth: 100,
    clientWidth: 100,
    scrollHeight: 40,
    clientHeight: 40,
    isLeaf: true,
    isInteractive: false,
    isPopover: false,
    isFloating: false,
    ignored: false,
    peerGroup: null,
    gridRow: null,
    gridCol: null,
    gridRowTrackPx: null,
    textSnippet: null,
    ...overrides,
  };
}

test('Rust <-> JS parity: audit detects identical findings across all core rules', () => {
  assert.ok(fs.existsSync(RUST_BIN), `Missing release binary at ${RUST_BIN}`);
  const snapshots = [
    {
      viewportId: 'mobile-390',
      viewportWidthPx: 390,
      viewportHeightPx: 844,
      url: 'http://localhost/parity',
      nodes: [
        makeNode({ id: 'hero', parentId: null, isLeaf: false, rect: { x: 0, y: 0, w: 390, h: 400 } }),
        makeNode({ id: 'wide-title', parentId: 'hero', rect: { x: 24, y: 20, w: 420, h: 48 }, textSnippet: 'comp-secret-id leaked' }),
        makeNode({ id: 'sib-a', parentId: 'hero', rect: { x: 24, y: 100, w: 200, h: 40 } }),
        makeNode({ id: 'sib-b', parentId: 'hero', rect: { x: 24, y: 120, w: 200, h: 40 } }),
        makeNode({
          id: 'clipped-bar',
          parentId: 'hero',
          overflow: 'hidden',
          overflowX: 'hidden',
          rect: { x: 24, y: 200, w: 240, h: 36 },
          clientWidth: 240,
          scrollWidth: 310,
          clientHeight: 36,
          scrollHeight: 36,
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
          rect: { x: 24, y: 260, w: 200, h: 88 },
          gridRow: 1,
          gridCol: 1,
          gridRowTrackPx: 48,
        }),
        makeNode({ id: 'tiny-btn', parentId: 'hero', isInteractive: true, rect: { x: 24, y: 360, w: 14, h: 14 } }),
      ],
    },
  ];
  const options = { minTargetPx: 24, forbiddenText: ['\\bcomp-[a-z0-9-]+\\b'] };
  const jsRes = audit(snapshots, options);
  const rustRes = runRust('audit', { snapshots, options });

  assert.equal(jsRes.ok, rustRes.ok);
  assert.deepEqual(signature(jsRes), signature(rustRes));
});

test('Rust <-> JS parity: diff detects identical regressions & ignores coincidental alignment', () => {
  const before = [
    {
      viewportId: 'desktop-1280',
      viewportWidthPx: 1280,
      viewportHeightPx: 900,
      url: 'http://localhost/diff',
      nodes: [
        makeNode({ id: 'sec-hero', parentId: null, isLeaf: false, rect: { x: 0, y: 0, w: 1280, h: 300 } }),
        makeNode({ id: 'sec-footer', parentId: null, isLeaf: false, rect: { x: 0, y: 700, w: 1280, h: 120 } }),
        makeNode({ id: 'h1', parentId: 'sec-hero', rect: { x: 64, y: 40, w: 400, h: 48 } }),
        makeNode({ id: 'sub', parentId: 'sec-hero', rect: { x: 64, y: 108, w: 400, h: 28 } }),
        makeNode({ id: 'footer-logo', parentId: 'sec-footer', rect: { x: 64, y: 740, w: 140, h: 24 } }),
      ],
    },
  ];
  const after = [
    {
      viewportId: 'desktop-1280',
      viewportWidthPx: 1280,
      viewportHeightPx: 900,
      url: 'http://localhost/diff',
      nodes: [
        makeNode({ id: 'sec-hero', parentId: null, isLeaf: false, rect: { x: 0, y: 0, w: 1280, h: 300 } }),
        makeNode({ id: 'sec-footer', parentId: null, isLeaf: false, rect: { x: 0, y: 700, w: 1280, h: 120 } }),
        // h1 grew to overlap sub and shifted left by 16px (different from footer-logo, which must NOT trigger drift!)
        makeNode({ id: 'h1', parentId: 'sec-hero', rect: { x: 80, y: 40, w: 400, h: 86 } }),
        makeNode({ id: 'sub', parentId: 'sec-hero', rect: { x: 64, y: 108, w: 400, h: 28 } }),
        makeNode({ id: 'footer-logo', parentId: 'sec-footer', rect: { x: 64, y: 740, w: 140, h: 24 } }),
      ],
    },
  ];
  const jsRes = diff(before, after, {});
  const rustRes = runRust('diff', { before, after, options: {} });

  assert.equal(jsRes.ok, rustRes.ok);
  assert.deepEqual(signature(jsRes), signature(rustRes));
  assert.ok(
    !jsRes.findings.some((f) => f.nodeId === 'footer-logo' || f.secondaryNodeId === 'footer-logo'),
    'Coincidental footer alignment must produce 0 findings in both Rust and JS',
  );
});
