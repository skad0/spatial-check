import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import {
  DEFAULT_AUDIT_OPTIONS,
  DEFAULT_DIFF_OPTIONS,
  audit,
  diff,
  replayRecording,
  saveRecording,
} from '../src/index.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, '../../..');
const RUST_BIN = path.join(REPO_ROOT, 'target/release/spatial-check-core');
const RUST_SRC_DIR = path.join(REPO_ROOT, 'crates/spatial-check/src');

function canRunRustBin() {
  if (!fs.existsSync(RUST_BIN)) return false;
  try {
    execFileSync(RUST_BIN, ['audit'], {
      input: JSON.stringify({ snapshots: [], options: {} }),
      encoding: 'utf8',
      timeout: 3000,
    });
    return true;
  } catch {
    return false;
  }
}

function isRustBinFresh() {
  if (!fs.existsSync(RUST_BIN)) return false;
  const binMtime = fs.statSync(RUST_BIN).mtimeMs;
  for (const name of fs.readdirSync(RUST_SRC_DIR)) {
    const full = path.join(RUST_SRC_DIR, name);
    if (fs.statSync(full).isFile() && fs.statSync(full).mtimeMs > binMtime) {
      return false;
    }
  }
  return true;
}

function runRust(subcmd, payload) {
  const args = Array.isArray(subcmd) ? subcmd : [subcmd];
  const opts = { encoding: 'utf8', maxBuffer: 8 * 1024 * 1024 };
  if (payload !== undefined) opts.input = JSON.stringify(payload);
  const out = execFileSync(RUST_BIN, args, opts);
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

const RUST_AVAILABLE = canRunRustBin();
const RUST_FRESH = RUST_AVAILABLE && isRustBinFresh();

test('Conformance: canonical default thresholds & Rust option aliases work identically in JS', () => {
  assert.equal(DEFAULT_AUDIT_OPTIONS.tolerancePx, 2);
  assert.equal(DEFAULT_AUDIT_OPTIONS.overlapFloorPx, 2);
  assert.equal(DEFAULT_AUDIT_OPTIONS.clipTolPx, 2);
  assert.equal(DEFAULT_AUDIT_OPTIONS.noiseFloorPx, 3);
  assert.equal(DEFAULT_AUDIT_OPTIONS.peerAsymmetryPx, 8);
  assert.equal(DEFAULT_DIFF_OPTIONS.minGapPx, 2);

  // Rust-style `ignoreSelectors` works in JS audit()
  const snap = {
    viewportId: 'mobile-390',
    viewportWidthPx: 390,
    viewportHeightPx: 844,
    url: 'http://localhost/opt',
    nodes: [makeNode({ id: '[data-testid="skip-me"]', rect: { x: 20, y: 20, w: 500, h: 40 } })],
  };
  assert.equal(audit([snap], { ignoreSelectors: ['skip-me'] }).ok, true);

  // Rust-style DiffOptions aliases (`maxGapProximityPx`, `minGapBeforePx`, `overflowTolPx`) work in JS diff()
  const before = {
    viewportId: 'desktop',
    viewportWidthPx: 1280,
    viewportHeightPx: 800,
    nodes: [
      makeNode({ id: 'a', parentId: 'row', rect: { x: 0, y: 0, w: 100, h: 40 } }),
      makeNode({ id: 'b', parentId: 'row', rect: { x: 120, y: 0, w: 100, h: 40 } }),
    ],
  };
  const after = {
    viewportId: 'desktop',
    viewportWidthPx: 1280,
    viewportHeightPx: 800,
    nodes: [
      makeNode({ id: 'a', parentId: 'row', rect: { x: 0, y: 0, w: 118, h: 40 } }),
      makeNode({ id: 'b', parentId: 'row', rect: { x: 120, y: 0, w: 100, h: 40 } }),
    ],
  };
  const d = diff([before], [after], { maxGapProximityPx: 50, minGapBeforePx: 10, minGapPx: 4 });
  assert.equal(d.ok, false);
  assert.equal(d.findings[0].kind, 'GAP_COLLAPSE');
});

test('Conformance: unified v1 recording manifest, atomic writes, expectedFindings & legacy Rust blob compatibility', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'spatial-conformance-rec-'));
  try {
    const brokenSnap = {
      viewportId: 'mobile-390',
      viewportWidthPx: 390,
      viewportHeightPx: 844,
      url: 'http://localhost/rec',
      nodes: [makeNode({ id: 'wide', rect: { x: 20, y: 20, w: 460, h: 40 } })],
    };
    const expected = audit([brokenSnap]).findings;

    // 1. Canonical v1 save + expectedFindings golden replay
    const recDir = path.join(tmpDir, 'v1');
    const saved = saveRecording(recDir, {
      name: 'golden-check',
      steps: [{ name: 'overflow-step', snapshots: [brokenSnap], expectedFindings: expected }],
    });
    assert.equal(saved.manifest.schemaVersion, 1);
    assert.equal(saved.manifest.name, 'golden-check');
    assert.ok(fs.existsSync(path.join(recDir, 'blobs', `${saved.manifest.steps[0].snapshotHashes[0]}.json`)));
    // No leftover atomic temp files
    assert.equal(
      fs.readdirSync(recDir).filter((f) => f.startsWith('.spatial-tmp-')).length,
      0,
    );

    const replayOk = replayRecording(recDir);
    assert.equal(replayOk.ok, true);
    assert.deepEqual(replayOk.steps[0].mismatches, []);

    // 2. Legacy Rust manifest (`version`, `id`, `snapshotBlobs`, extensionless `blobs/<sha>`) replays cleanly in JS
    const legacyDir = path.join(tmpDir, 'legacy-rust');
    fs.mkdirSync(path.join(legacyDir, 'blobs'), { recursive: true });
    const hash = saved.manifest.steps[0].snapshotHashes[0];
    fs.copyFileSync(
      path.join(recDir, 'blobs', `${hash}.json`),
      path.join(legacyDir, 'blobs', hash),
    );
    fs.writeFileSync(
      path.join(legacyDir, 'journey.json'),
      JSON.stringify({
        version: 1,
        id: 'legacy-rust-rec',
        auditOptions: {},
        steps: [{ name: 's1', snapshotBlobs: [hash], expectedFindings: expected }],
      }),
      'utf8',
    );
    const legacyReplay = replayRecording(legacyDir);
    assert.equal(legacyReplay.ok, true);
    assert.equal(legacyReplay.name, 'legacy-rust-rec');
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('Rust <-> JS parity: audit detects identical findings across all core rules', (t) => {
  if (!RUST_AVAILABLE) {
    t.skip(`Rust binary unavailable/blocked in current environment (${RUST_BIN})`);
    return;
  }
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

test('Rust <-> JS parity: diff detects identical regressions & ignores coincidental alignment', (t) => {
  if (!RUST_AVAILABLE) {
    t.skip(`Rust binary unavailable/blocked in current environment (${RUST_BIN})`);
    return;
  }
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

test('Rust <-> JS parity (rebuilt binary): scroll-contained overflow, non-leaf overlap & cross-replay', (t) => {
  if (!RUST_FRESH) {
    t.skip('Rust release binary predates M0 source changes; rebuild with `cargo build --release` to run');
    return;
  }
  const snapshots = [
    {
      viewportId: 'mobile-390',
      viewportWidthPx: 390,
      viewportHeightPx: 844,
      url: 'http://localhost/m0-parity',
      nodes: [
        makeNode({ id: 'scroller', parentId: null, isLeaf: false, overflowX: 'auto', rect: { x: 0, y: 0, w: 390, h: 100 } }),
        makeNode({ id: 'carousel-slide', parentId: 'scroller', rect: { x: 320, y: 10, w: 200, h: 60 } }),
        makeNode({ id: 'card-1', parentId: 'deck', isLeaf: false, rect: { x: 10, y: 120, w: 180, h: 80 } }),
        makeNode({ id: 'card-2', parentId: 'deck', isLeaf: false, rect: { x: 150, y: 120, w: 180, h: 80 } }),
      ],
    },
  ];
  const jsRes = audit(snapshots, {});
  const rustRes = runRust('audit', { snapshots, options: {} });
  assert.deepEqual(signature(jsRes), signature(rustRes));

  // JS save -> Rust replay cross-compatibility
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'spatial-cross-replay-'));
  try {
    saveRecording(tmpDir, {
      name: 'cross-lang',
      steps: [{ name: 's1', snapshots, expectedFindings: jsRes.findings }],
    });
    const rustReplay = runRust(['replay', tmpDir]);
    assert.equal(rustReplay.passed, true);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
