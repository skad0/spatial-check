// Randomized differential test: the JS and Rust/WASM engines must return identical reports
// (kinds, ids, messages and metrics), so either one can back the same CI gate.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { audit } from '../src/audit.mjs';
import { diff } from '../src/diff.mjs';
import { loadWasmEngine } from '../src/wasm.mjs';

const CASES = 1500;

function createRandom(seed) {
  let a = seed;
  const next = () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const int = (n) => Math.floor(next() * n);
  return { int, pick: (list) => list[int(list.length)], chance: (p) => next() < p };
}

function randomSnapshot({ int, pick, chance }) {
  const nodes = [];
  const count = 3 + int(10);
  for (let i = 0; i < count; i++) {
    const w = pick([0, 1, 20.5, 80, 100.13, 200, 420]);
    const h = pick([0, 1, 18, 40, 48.37, 60, 100]);
    const overflowX = pick(['visible', 'visible', 'visible', 'hidden', 'auto', 'clip']);
    const overflowY = pick([overflowX, 'visible', 'hidden', 'scroll']);
    const isPopover = chance(0.12);
    nodes.push({
      id: `n${i}`,
      parentId: i > 0 && chance(0.85) ? `n${int(i)}` : pick([null, 'missing']),
      display: pick(['block', 'block', 'inline']),
      rect: { x: int(45) * 10 - 20, y: int(30) * 4.25, w, h },
      ...(isPopover && chance(0.5) ? { viewportRect: { x: int(40) * 10 - 10, y: int(20) * 5 - 5, w, h } } : {}),
      overflow: overflowX === overflowY ? overflowX : `${overflowX} ${overflowY}`,
      // A missing axis falls back to the shorthand.
      ...(chance(0.9) || overflowX !== overflowY ? { overflowX, overflowY } : {}),
      scrollWidth: w + pick([0, 0, 0, 30]),
      clientWidth: w,
      scrollHeight: h + pick([0, 0, 0, 12]),
      clientHeight: h,
      isLeaf: chance(0.6),
      isInteractive: chance(0.3),
      isPopover,
      isFloating: isPopover || chance(0.1),
      ...(chance(0.6) ? { inkRect: { x: int(45) * 10 - 20, y: int(30) * 4.25, w: pick([0, 30, 120.5, 260]), h: pick([0, 14, 20.5, 44]) } } : {}),
      ignored: chance(0.05),
      clipIntent: pick([null, null, null, 'x', 'y', 'both']),
      allowsOverlap: chance(0.1),
      ...(i < 2 && chance(0.4) ? { isPageWrapper: true } : {}),
      ...(chance(0.1) ? { isTransformed: true } : {}),
      ...(chance(0.25) ? { occludedBy: { id: `n${int(count)}`, coveredPx: pick([4, 8, 30]), textPx: 90 } } : {}),
      ...(chance(0.1) ? { brokenWord: { word: pick(['Extra', 'Größe "x"']), lines: 2 + int(3) } } : {}),
      ...(chance(0.15) ? { isCollapsed: true } : {}),
      peerGroup: chance(0.4) ? pick(['g1', 'g2']) : null,
      gridRow: pick([null, 1, 2]),
      gridCol: pick([null, 1, 2]),
      gridRowTrackPx: chance(0.2) ? pick([40, 60]) : null,
      textSnippet: pick(['', 'Undefined thing', 'raw {{token}}', 'ok text']),
    });
  }
  return { viewportId: pick(['v', '']), viewportWidthPx: pick([390, 390, 1280]), viewportHeightPx: 120, url: '', measuresHiddenText: chance(0.7), nodes };
}

/** Give some nodes the positional ids the probe emits for elements without a test id. */
function usePositionalIds(snapshot, { chance }) {
  const next = structuredClone(snapshot);
  const renamed = new Map();
  const counts = {};
  for (const n of next.nodes) {
    const parent = renamed.get(n.parentId) ?? n.parentId;
    const index = (counts[parent] = (counts[parent] || 0) + 1);
    const id = n.isPositional ?? (n.isPositional = chance(0.6)) ? `${parent ? `${parent} > ` : ''}div:nth-of-type(${index})` : n.id;
    renamed.set(n.id, id);
    Object.assign(n, { id, parentId: parent });
  }
  for (const n of next.nodes) if (n.occludedBy) n.occludedBy.id = renamed.get(n.occludedBy.id) ?? n.occludedBy.id;
  return next;
}

/** Insert or remove siblings, which shifts every later positional id. */
function restructure(snapshot, { int, chance }) {
  const next = structuredClone(snapshot);
  if (chance(0.5)) {
    const at = int(next.nodes.length);
    next.nodes.splice(at, 0, { ...next.nodes[at], id: 'added', textSnippet: 'added', isPositional: true });
  }
  if (chance(0.3)) next.nodes.splice(int(next.nodes.length), 1);
  if (chance(0.3)) next.nodes[int(next.nodes.length)].textSnippet = 'edited';
  return next;
}

function mutate(snapshot, { pick, chance }) {
  const next = structuredClone(snapshot);
  for (const n of next.nodes) {
    if (chance(0.4)) n.rect.x += pick([-30, -4, 4, 12]);
    if (chance(0.4)) n.rect.y += pick([-16, -3, 5, 20]);
    if (chance(0.2)) n.rect.h += pick([10, 30]);
    if (n.inkRect && chance(0.3)) n.inkRect.x += pick([-40, 25]);
    if (chance(0.1)) n.scrollWidth += 40;
  }
  return next;
}

// JSON round trip normalizes -0, which only the in-memory JS report can carry.
const comparable = ({ durationMs: _drop, ...report }) => JSON.parse(JSON.stringify(report));

test('JS and WASM engines return identical audit and diff reports on random layouts', async () => {
  const wasm = await loadWasmEngine({ fallbackToJs: false });
  const random = createRandom(7);
  const ruleSets = [
    undefined,
    null,
    [],
    ['HORIZONTAL_OVERFLOW', 'OVERLAP', 'PEER_ASYMMETRY', 'GAP_COLLAPSE'],
    { CONTAINER_CLIP: false, POPOVER_CLIP: true, ALIGNMENT_DRIFT: 0 },
    { HORIZONTAL_OVERFLOW: 'warning', UNINTENDED_OVERLAP: 'warning', OVERLAP: 'warning', PEER_ASYMMETRY: 'error' },
    { TEXT_OCCLUDED: false, BROKEN_WORD: 'error' },
  ];
  let findings = 0;
  for (let i = 0; i < CASES; i++) {
    const source = randomSnapshot(random);
    for (const n of source.nodes) n.isPositional = random.chance(0.6);
    const before = [usePositionalIds(source, random)];
    const after = [usePositionalIds(mutate(restructure(source, random), random), random)];
    const rules = random.pick(ruleSets);
    const ignore = random.pick([{}, {}, { ignoreIds: ['n1'] }, { ignoreSelectors: ['n1'] }]);
    const auditOpts = {
      ...ignore,
      rules,
      minTargetPx: random.pick([null, true, 24]),
      forbiddenText: random.pick([null, /undefined/i, ['{{', /ok/], '[unclosed']),
    };
    const jsAudit = audit(before, auditOpts);
    assert.deepEqual(comparable(wasm.audit(before, auditOpts)), comparable(jsAudit), `audit case ${i}`);
    const diffOpts = { ...ignore, rules, ...random.pick([{}, { maxGapProximityPx: 50, tolerancePx: 5 }]) };
    const jsDiff = diff(before, after, diffOpts);
    assert.deepEqual(comparable(wasm.diff(before, after, diffOpts)), comparable(jsDiff), `diff case ${i}`);
    findings += jsAudit.findings.length + jsDiff.findings.length;
  }
  assert.ok(findings > CASES, `random layouts should exercise the detectors, got ${findings} findings`);
});

test('WASM rejects an unknown severity like JS does', async () => {
  const wasm = await loadWasmEngine({ fallbackToJs: false });
  for (const engine of [{ audit, diff }, wasm]) {
    assert.throws(() => engine.audit([], { rules: { PEER_ASYMMETRY: 'warn' } }), /rules\.PEER_ASYMMETRY: unknown severity "warn"/);
    assert.throws(() => engine.diff([], [], { rules: { OVERLAP: 'off' } }), /unknown severity "off"/);
  }
});

test('WASM refuses regex features it cannot run instead of matching nothing', async () => {
  const wasm = await loadWasmEngine({ fallbackToJs: false });
  const snapshot = { viewportId: 'v', viewportWidthPx: 390, viewportHeightPx: 800, nodes: [{ id: 'a', textSnippet: 'id-leak' }] };
  assert.throws(() => wasm.audit(snapshot, { forbiddenText: [/id-(?!ok)\w+/] }), /unsupported forbiddenText pattern/);
});
