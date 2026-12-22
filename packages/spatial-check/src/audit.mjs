// Pure zero-dependency single-state geometry audit engine.
// Matches INTERFACE.md 1:1 with crates/spatial-check.

export const DEFAULT_AUDIT_OPTIONS = Object.freeze({
  tolerancePx: 2,
  overlapFloorPx: 2,
  clipTolPx: 2,
  noiseFloorPx: 3,
  peerAsymmetryPx: 8,
  hiddenTextPx: 8,
  minTargetPx: null,
  forbiddenText: null,
  rules: null,
  ignoreIds: null,
});

export const AUDIT_KINDS = Object.freeze([
  'HORIZONTAL_OVERFLOW',
  'UNINTENDED_OVERLAP',
  'CONTAINER_CLIP',
  'POPOVER_CLIP',
  'GRID_ROW_CRUSH',
  'PEER_ASYMMETRY',
  'TARGET_TOO_SMALL',
  'FORBIDDEN_TEXT',
  'TEXT_OCCLUDED',
  'BROKEN_WORD',
  'SECTION_COLLAPSE',
]);

const MAX_DEPTH = 64;

export function roundPx(n) {
  return Math.round(n * 100) / 100;
}

export function isClipAxis(axisVal, shorthandVal) {
  const v = axisVal || shorthandVal || 'visible';
  return v === 'hidden' || v === 'clip';
}

export function isContainedAxis(axisVal, shorthandVal) {
  const v = axisVal || shorthandVal || 'visible';
  return v === 'hidden' || v === 'clip' || v === 'auto' || v === 'scroll';
}

export function isScrollAxis(axisVal, shorthandVal) {
  const v = axisVal || shorthandVal || 'visible';
  return v === 'auto' || v === 'scroll';
}

export function sortFindings(findings) {
  return findings.sort((a, b) => {
    if (a.viewportId !== b.viewportId) return a.viewportId < b.viewportId ? -1 : 1;
    if (a.kind !== b.kind) return a.kind < b.kind ? -1 : 1;
    if (a.nodeId !== b.nodeId) return a.nodeId < b.nodeId ? -1 : 1;
    const sa = a.secondaryNodeId ?? '';
    const sb = b.secondaryNodeId ?? '';
    if (sa !== sb) return sa < sb ? -1 : 1;
    if (a.message !== b.message) return a.message < b.message ? -1 : 1;
    return 0;
  });
}

export function isRuleEnabled(kind, rulesOption) {
  if (!rulesOption) return true;
  if (Array.isArray(rulesOption)) return rulesOption.includes(kind);
  if (typeof rulesOption === 'object') {
    if (kind in rulesOption) return Boolean(rulesOption[kind]);
    return true;
  }
  return true;
}

/** Rules that report a likely problem rather than a certain one. All others are errors by default. */
const WARNING_BY_DEFAULT = new Set(['BROKEN_WORD', 'SECTION_COLLAPSE']);

/** Severity of a rule's findings: the caller's choice in `rules`, or else the rule's default. */
export function severityOf(kind, rulesOption) {
  const chosen = rulesOption && !Array.isArray(rulesOption) ? rulesOption[kind] : null;
  if (chosen === 'error' || chosen === 'warning') return chosen;
  return WARNING_BY_DEFAULT.has(kind) ? 'warning' : 'error';
}

/** A misspelled severity would otherwise just turn the rule on, and fail builds it should not. */
export function validateRules(rulesOption) {
  if (!rulesOption || typeof rulesOption !== 'object' || Array.isArray(rulesOption)) return;
  for (const [kind, value] of Object.entries(rulesOption)) {
    if (typeof value === 'string' && value !== 'error' && value !== 'warning') {
      throw new TypeError(`rules.${kind}: unknown severity "${value}" (expected true, false, "error" or "warning")`);
    }
  }
}

export function isNodeIgnored(node, ignoreSet, ignoreSelectors) {
  if (node.ignored) return true;
  if (ignoreSet && ignoreSet.has(node.id)) return true;
  if (ignoreSelectors && ignoreSelectors.length > 0) {
    for (const sel of ignoreSelectors) {
      if (sel && (node.id === sel || node.id.includes(sel))) return true;
    }
  }
  return false;
}

export function normalizeAuditOptions(options = {}) {
  const opts = { ...DEFAULT_AUDIT_OPTIONS, ...options };
  validateRules(opts.rules);
  const ignoreSet = opts.ignoreIds ? new Set(opts.ignoreIds) : null;
  const ignoreSelectors = Array.isArray(opts.ignoreSelectors) ? opts.ignoreSelectors.filter(Boolean) : [];
  return { ...opts, ignoreSet, ignoreSelectors };
}

function compilePatterns(forbiddenText) {
  if (!forbiddenText) return [];
  const list = Array.isArray(forbiddenText) ? forbiddenText : [forbiddenText];
  const out = [];
  for (const entry of list) {
    // `{ pattern, flags }` is the JSON form of a RegExp (recordings, WASM).
    const item = entry && typeof entry.pattern === 'string' ? new RegExp(entry.pattern, entry.flags || '') : entry;
    if (item instanceof RegExp) {
      out.push({
        source: item.toString(),
        test: (text) => new RegExp(item.source, item.flags.replace(/[gy]/g, '')).exec(text),
      });
    } else if (typeof item === 'string' && item.length > 0) {
      let rx = null;
      try {
        rx = new RegExp(item);
      } catch {
        rx = null;
      }
      out.push({
        source: item,
        test: (text) => {
          if (rx) return rx.exec(text);
          const idx = text.indexOf(item);
          return idx >= 0 ? [item] : null;
        },
      });
    }
  }
  return out;
}

const contains = (outer, inner, tol) =>
  inner.x >= outer.x - tol &&
  inner.y >= outer.y - tol &&
  inner.x + inner.w <= outer.x + outer.w + tol &&
  inner.y + inner.h <= outer.y + outer.h + tol;

/** Text painted behind another element, as measured by the probe. */
export function detectHiddenText(snapshot, opts = {}) {
  const hiddenTextPx = opts.hiddenTextPx ?? DEFAULT_AUDIT_OPTIONS.hiddenTextPx;
  const nodes = snapshot.nodes || [];
  if (!nodes.some((n) => n.occludedBy)) return [];
  const isIgnored = (n) => isNodeIgnored(n, opts.ignoreSet ?? null, opts.ignoreSelectors);
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const hits = [];
  for (const n of nodes) {
    if (!n.occludedBy || n.occludedBy.coveredPx < hiddenTextPx || isIgnored(n)) continue;
    const cover = byId.get(n.occludedBy.id);
    if (cover && !isIgnored(cover)) hits.push({ node: n, cover, coveredPx: n.occludedBy.coveredPx, textPx: n.occludedBy.textPx });
  }
  return hits;
}

/** Tells whether text in one of two boxes is hidden behind the other. */
function hiddenTextLookup(snapshot, hits) {
  const byId = new Map((snapshot.nodes || []).map((n) => [n.id, n]));
  const isWithin = (n, box) => {
    let cur = n;
    for (let depth = 0; cur && depth < MAX_DEPTH; depth++) {
      if (cur === box) return true;
      cur = cur.parentId ? byId.get(cur.parentId) : undefined;
    }
    return false;
  };
  return (a, b) => hits.some((h) => (isWithin(h.node, a) && isWithin(h.cover, b)) || (isWithin(h.node, b) && isWithin(h.cover, a)));
}

/**
 * Accepts text placed on top of a picture or panel: one box lies inside the other, it holds text that
 * does not run into text of the other, and none is hidden. Needs a snapshot that says which text is hidden.
 */
function deliberateStacking(snapshot, opts, floorPx) {
  if (!snapshot.measuresHiddenText) return () => false;
  const isHidden = hiddenTextLookup(snapshot, detectHiddenText(snapshot, opts));
  let texts = null; // box id -> text painted in it or in what it holds
  const textsIn = (box) => {
    if (!texts) {
      const byId = new Map(snapshot.nodes.map((n) => [n.id, n]));
      texts = new Map();
      for (const n of snapshot.nodes) {
        if (!n.textSnippet || !n.inkRect) continue;
        let cur = n;
        for (let depth = 0; cur && depth < MAX_DEPTH; depth++) {
          if (!texts.has(cur.id)) texts.set(cur.id, []);
          texts.get(cur.id).push(n.inkRect);
          cur = cur.parentId ? byId.get(cur.parentId) : undefined;
        }
      }
    }
    return texts.get(box.id) || [];
  };
  const collide = (p, q) =>
    Math.min(p.x + p.w, q.x + q.w) - Math.max(p.x, q.x) > floorPx &&
    Math.min(p.y + p.h, q.y + q.h) - Math.max(p.y, q.y) > Math.max(floorPx, Math.min(p.h, q.h) * SPILL_MIN_HEIGHT_RATIO);
  return (a, b) => {
    const isInside = (inner, outer) => contains(outer.rect, inner.rect, floorPx) && textsIn(inner).length > 0;
    if (!isInside(a, b) && !isInside(b, a)) return false;
    return !textsIn(a).some((p) => textsIn(b).some((q) => collide(p, q))) && !isHidden(a, b);
  };
}

export function detectSiblingOverlaps(snapshot, opts = {}) {
  const overlapFloorPx = opts.overlapFloorPx ?? DEFAULT_AUDIT_OPTIONS.overlapFloorPx;
  const ignoreSet = opts.ignoreSet ?? null;
  const groups = new Map();

  for (const n of snapshot.nodes || []) {
    if (isNodeIgnored(n, ignoreSet, opts.ignoreSelectors)) continue;
    if (n.isFloating || n.isPopover || n.allowsOverlap) continue;
    // Allow both leaf siblings and non-leaf container siblings (e.g. overlapping cards/sections),
    // while skipping inline non-leaf wrappers whose multi-line bounding boxes legitimately intersect.
    if (!n.isLeaf && n.display === 'inline') continue;
    if (!n.rect || n.rect.w <= 0 || n.rect.h <= 0) continue;
    const parentKey = n.parentId || ''; // top-level nodes are siblings of each other
    let list = groups.get(parentKey);
    if (!list) {
      list = [];
      groups.set(parentKey, list);
    }
    list.push(n);
  }

  const isDeliberate = deliberateStacking(snapshot, opts, overlapFloorPx);
  const hits = [];
  for (const siblings of groups.values()) {
    if (siblings.length < 2) continue;
    // Sweep along the axis the siblings are spread over, so a long list is not compared pairwise.
    const spread = (pos) => {
      let lo = Infinity;
      let hi = -Infinity;
      for (const n of siblings) {
        lo = Math.min(lo, n.rect[pos]);
        hi = Math.max(hi, n.rect[pos]);
      }
      return hi - lo;
    };
    const [pos, size] = spread('y') > spread('x') ? ['y', 'h'] : ['x', 'w'];
    const sorted = siblings.slice().sort((a, b) => a.rect[pos] - b.rect[pos]);
    for (let i = 0; i < sorted.length; i++) {
      const a = sorted[i];
      const aRight = a.rect.x + a.rect.w;
      const aEnd = a.rect[pos] + a.rect[size];
      for (let j = i + 1; j < sorted.length; j++) {
        const b = sorted[j];
        if (b.rect[pos] >= aEnd - overlapFloorPx) break;
        // Text on neighbouring lines: line boxes may be shorter than the glyph boxes in them.
        if (a.display === 'inline' && b.display === 'inline') continue;
        const ix = Math.min(aRight, b.rect.x + b.rect.w) - Math.max(a.rect.x, b.rect.x);
        const iy = Math.min(a.rect.y + a.rect.h, b.rect.y + b.rect.h) - Math.max(a.rect.y, b.rect.y);
        if (ix > overlapFloorPx && iy > overlapFloorPx && !isDeliberate(a, b)) {
          const [first, second] = a.id <= b.id ? [a, b] : [b, a];
          hits.push({
            a: first,
            b: second,
            overlapXPx: roundPx(ix),
            overlapYPx: roundPx(iy),
            overlapAreaPx: roundPx(ix * iy),
          });
        }
      }
    }
  }
  return hits;
}

// Glyphs do not fill their line: boxes of tightly set lines overlap by up to about a third.
const SPILL_MIN_HEIGHT_RATIO = 0.35;

/**
 * Content that leaves its container and covers other content, whatever their parents: a long name
 * running into the next table cell. Containers that themselves overlap are `detectSiblingOverlaps`'
 * business, so nothing is reported twice.
 */
export function detectContentSpills(snapshot, opts = {}) {
  const overlapFloorPx = opts.overlapFloorPx ?? DEFAULT_AUDIT_OPTIONS.overlapFloorPx;
  const nodes = snapshot.nodes || [];
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const parentOf = (n) => (n.parentId ? byId.get(n.parentId) : undefined);

  /** The element and its ancestors, nearest first. */
  const lineage = (n) => {
    const chain = [];
    for (let cur = n; cur && chain.length < MAX_DEPTH; cur = parentOf(cur)) chain.push(cur);
    return chain;
  };
  // Dialogs, menus, floats and sticky bars cover the page on purpose, so compare only within one.
  const layerOf = (n) => lineage(n).find((a) => a.isFloating || a.isPopover || a.allowsOverlap)?.id ?? '';
  const isApart = (a, b) =>
    Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x) <= overlapFloorPx ||
    Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y) <= overlapFloorPx;

  const layers = new Map();
  for (const n of nodes) {
    if (!n.inkRect || n.inkRect.w <= 0 || n.inkRect.h <= 0 || n.allowsOverlap) continue;
    if (isNodeIgnored(n, opts.ignoreSet ?? null, opts.ignoreSelectors)) continue;
    const layer = layerOf(n);
    if (!layers.has(layer)) layers.set(layer, []);
    layers.get(layer).push(n);
  }

  const hits = [];
  for (const items of layers.values()) {
    items.sort((a, b) => a.inkRect.y - b.inkRect.y);
    for (let i = 0; i < items.length; i++) {
      const a = items[i];
      for (let j = i + 1; j < items.length; j++) {
        const b = items[j];
        const iy = Math.min(a.inkRect.y + a.inkRect.h, b.inkRect.y + b.inkRect.h) - b.inkRect.y;
        if (b.inkRect.y >= a.inkRect.y + a.inkRect.h - overlapFloorPx) break;
        const ix = Math.min(a.inkRect.x + a.inkRect.w, b.inkRect.x + b.inkRect.w) - Math.max(a.inkRect.x, b.inkRect.x);
        const minHeight = Math.min(a.inkRect.h, b.inkRect.h);
        if (ix <= overlapFloorPx || iy <= overlapFloorPx || iy < minHeight * SPILL_MIN_HEIGHT_RATIO) continue;

        // The two boxes just below the closest common ancestor.
        const chainA = lineage(a);
        const chainB = lineage(b);
        if (chainA.includes(b) || chainB.includes(a)) continue;
        const inA = new Set(chainA);
        const branchB = chainB.find((n) => !inA.has(n) && (!parentOf(n) || inA.has(parentOf(n))));
        const inB = new Set(chainB);
        const branchA = chainA.find((n) => !inB.has(n) && (!parentOf(n) || inB.has(parentOf(n))));
        if (!branchA?.rect || !branchB?.rect || !isApart(branchA.rect, branchB.rect)) continue;

        const [first, second] = a.id <= b.id ? [a, b] : [b, a];
        hits.push({ a: first, b: second, overlapXPx: roundPx(ix), overlapYPx: roundPx(iy), overlapAreaPx: roundPx(ix * iy) });
      }
    }
  }
  return hits;
}

/**
 * Elements inside the page wrapper with content past the edge of the viewport, in themselves or in
 * what they hold. The wrapper cuts that content off. Decoration has no content; a floating box
 * entirely off-screen is parked there, like a closed drawer; and sliders move their contents with
 * a transform, often with only the page wrapper to clip them.
 */
function findCutByPageWrapper(nodes, byId, vpW, tolerancePx, isSkipped) {
  const cut = new Set();
  for (const n of nodes) {
    const ink = losableInk(n, vpW, tolerancePx);
    if (!ink || isSkipped(n)) continue;
    if (ink.x + ink.w - vpW <= tolerancePx && -ink.x <= tolerancePx) continue;
    const chain = [];
    let isParked = false;
    let cur = n;
    while (cur && !cur.isPageWrapper && chain.length < MAX_DEPTH) {
      chain.push(cur.id);
      if (cur.isTransformed) isParked = true;
      if (cur.isFloating && cur.rect && (cur.rect.x >= vpW || cur.rect.x + cur.rect.w <= 0)) isParked = true;
      cur = cur.parentId ? byId.get(cur.parentId) : undefined;
    }
    if (cur?.isPageWrapper && !isParked) for (const id of chain) cut.add(id);
    if (n.isPageWrapper) cut.add(n.id); // its own text
  }
  return cut;
}

/** Painted content that can be lost. Text moved off-screen from a box that is on it, as in image replacement, is hidden on purpose. */
function losableInk(n, vpW, tolerancePx) {
  const ink = n.inkRect;
  if (!ink || ink.w <= 0 || ink.h <= 0) return null;
  const isAway = ink.x + ink.w <= 0 || ink.x >= vpW;
  const boxFits = n.rect && n.rect.x >= -tolerancePx && n.rect.x + n.rect.w <= vpW + tolerancePx;
  return isAway && boxFits ? null : ink;
}

export function detectHorizontalOverflows(snapshot, opts = {}) {
  const tolerancePx = opts.tolerancePx ?? DEFAULT_AUDIT_OPTIONS.tolerancePx;
  const ignoreSet = opts.ignoreSet ?? null;
  const ignoreSelectors = opts.ignoreSelectors ?? null;
  const nodes = snapshot.nodes || [];
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const vpW = snapshot.viewportWidthPx;
  const hits = [];
  if (!(vpW > 0)) return hits;
  const cut = nodes.some((n) => n.isPageWrapper)
    ? findCutByPageWrapper(nodes, byId, vpW, tolerancePx, (n) => isNodeIgnored(n, ignoreSet, ignoreSelectors))
    : null;

  for (const n of nodes) {
    if (isNodeIgnored(n, ignoreSet, ignoreSelectors)) continue;
    if (n.isPopover) continue;
    if (!n.rect || n.rect.w <= 0 || n.rect.h <= 0) continue;

    // Skip descendants whose horizontal overflow is contained by an overflow-x hidden/clip/auto/scroll ancestor.
    let containedByAncestor = false;
    let isInPageWrapper = false;
    let curParent = n.parentId;
    let guard = 0;
    while (curParent && guard++ < 64) {
      const anc = byId.get(curParent);
      if (!anc) break;
      if (anc.isPageWrapper) isInPageWrapper = true;
      else if (isContainedAxis(anc.overflowX, anc.overflow)) {
        containedByAncestor = true;
        break;
      }
      curParent = anc.parentId;
    }
    if (containedByAncestor || (isInPageWrapper && !cut.has(n.id))) continue;

    // Nothing scrolls inside the wrapper, so text that sticks out of its element is lost as well.
    const ink = ((isInPageWrapper || (n.isPageWrapper && cut.has(n.id))) && losableInk(n, vpW, tolerancePx)) || n.rect;
    const left = Math.min(n.rect.x, ink.x);
    const right = Math.max(n.rect.x + n.rect.w, ink.x + ink.w);
    const overflowRightPx = right - vpW;
    const overflowLeftPx = -left;
    if (overflowRightPx > tolerancePx || overflowLeftPx > tolerancePx) {
      hits.push({
        node: n,
        overflowRightPx: roundPx(Math.max(0, overflowRightPx)),
        overflowLeftPx: roundPx(Math.max(0, overflowLeftPx)),
        nodeRightPx: roundPx(right),
        nodeLeftPx: roundPx(left),
        viewportWidthPx: vpW,
      });
    }
  }
  return hits;
}

export function detectPopoverClips(snapshot, opts = {}) {
  const clipTolPx = opts.clipTolPx ?? DEFAULT_AUDIT_OPTIONS.clipTolPx;
  const ignoreSet = opts.ignoreSet ?? null;
  const nodes = snapshot.nodes || [];
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const hits = [];
  const clippingAncestorIds = new Set();

  for (const n of nodes) {
    if (isNodeIgnored(n, ignoreSet, opts.ignoreSelectors)) continue;
    if (!n.isPopover || !n.rect || n.rect.w <= 0 || n.rect.h <= 0) continue;

    // 1. Check overflow: hidden/clip ancestors
    let curParent = n.parentId;
    let guard = 0;
    while (curParent && guard++ < 64) {
      const anc = byId.get(curParent);
      if (!anc) break;
      const clipX = isClipAxis(anc.overflowX, anc.overflow);
      const clipY = isClipAxis(anc.overflowY, anc.overflow);
      if ((clipX || clipY) && anc.rect && anc.rect.w > 0 && anc.rect.h > 0) {
        const clipLeftPx = clipX ? Math.max(0, anc.rect.x - n.rect.x) : 0;
        const clipRightPx = clipX ? Math.max(0, (n.rect.x + n.rect.w) - (anc.rect.x + anc.rect.w)) : 0;
        const clipTopPx = clipY ? Math.max(0, anc.rect.y - n.rect.y) : 0;
        const clipBottomPx = clipY ? Math.max(0, (n.rect.y + n.rect.h) - (anc.rect.y + anc.rect.h)) : 0;
        if (clipLeftPx > clipTolPx || clipRightPx > clipTolPx || clipTopPx > clipTolPx || clipBottomPx > clipTolPx) {
          clippingAncestorIds.add(anc.id);
          hits.push({
            node: n,
            ancestor: anc,
            clippedBy: 'ancestor',
            clipTopPx: roundPx(clipTopPx),
            clipRightPx: roundPx(clipRightPx),
            clipBottomPx: roundPx(clipBottomPx),
            clipLeftPx: roundPx(clipLeftPx),
          });
          break;
        }
      }
      curParent = anc.parentId;
    }

    // 2. Check viewport bounds
    const vr = n.viewportRect || n.rect;
    const vpW = snapshot.viewportWidthPx;
    const vpH = snapshot.viewportHeightPx;
    const vpLeft = Math.max(0, -vr.x);
    const vpTop = Math.max(0, -vr.y);
    const vpRight = vpW > 0 ? Math.max(0, (vr.x + vr.w) - vpW) : 0;
    const vpBottom = vpH > 0 ? Math.max(0, (vr.y + vr.h) - vpH) : 0;
    if (vpLeft > clipTolPx || vpTop > clipTolPx || vpRight > clipTolPx || vpBottom > clipTolPx) {
      hits.push({
        node: n,
        ancestor: null,
        clippedBy: 'viewport',
        clipTopPx: roundPx(vpTop),
        clipRightPx: roundPx(vpRight),
        clipBottomPx: roundPx(vpBottom),
        clipLeftPx: roundPx(vpLeft),
      });
    }
  }

  return { hits, clippingAncestorIds };
}

export function detectContainerClips(snapshot, opts = {}) {
  const clipTolPx = opts.clipTolPx ?? DEFAULT_AUDIT_OPTIONS.clipTolPx;
  const ignoreSet = opts.ignoreSet ?? null;
  const popoverClippingAncestors = opts.popoverClippingAncestors ?? new Set();
  const nodes = snapshot.nodes || [];
  const childrenByParent = new Map();

  for (const n of nodes) {
    if (!n.parentId || isNodeIgnored(n, ignoreSet, opts.ignoreSelectors)) continue;
    let list = childrenByParent.get(n.parentId);
    if (!list) {
      list = [];
      childrenByParent.set(n.parentId, list);
    }
    list.push(n);
  }

  const hits = [];
  for (const n of nodes) {
    if (isNodeIgnored(n, ignoreSet, opts.ignoreSelectors)) continue;
    if (!n.rect || n.rect.w <= 0 || n.rect.h <= 0) continue;
    // Ellipsis, line clamping and clip-path cut content on purpose.
    // What the page wrapper cuts off sideways is HORIZONTAL_OVERFLOW's business.
    const clipX = !n.isPageWrapper && isClipAxis(n.overflowX, n.overflow) && n.clipIntent !== 'x' && n.clipIntent !== 'both';
    const clipY = isClipAxis(n.overflowY, n.overflow) && n.clipIntent !== 'y' && n.clipIntent !== 'both';
    if (!clipX && !clipY) continue;

    // Check direct non-popover children extending outside container bounds
    const children = childrenByParent.get(n.id) || [];
    let reportedChild = false;
    for (const child of children) {
      if (child.isPopover || !child.rect || child.rect.w <= 0 || child.rect.h <= 0) continue;
      const cxLeft = clipX ? Math.max(0, n.rect.x - child.rect.x) : 0;
      const cxRight = clipX ? Math.max(0, (child.rect.x + child.rect.w) - (n.rect.x + n.rect.w)) : 0;
      const cyTop = clipY ? Math.max(0, n.rect.y - child.rect.y) : 0;
      const cyBottom = clipY ? Math.max(0, (child.rect.y + child.rect.h) - (n.rect.y + n.rect.h)) : 0;
      if (cxLeft > clipTolPx || cxRight > clipTolPx || cyTop > clipTolPx || cyBottom > clipTolPx) {
        hits.push({
          node: n,
          child,
          clipXPx: roundPx(Math.max(cxLeft, cxRight)),
          clipYPx: roundPx(Math.max(cyTop, cyBottom)),
          reason: 'child-overflow',
        });
        reportedChild = true;
      }
    }
    if (reportedChild) continue;

    // Skip scroll-based clip if this container only clipped an open popover (reported as POPOVER_CLIP)
    if (popoverClippingAncestors.has(n.id)) continue;

    const scrollOverX = clipX && typeof n.scrollWidth === 'number' && typeof n.clientWidth === 'number' && n.clientWidth > 0
      ? n.scrollWidth - n.clientWidth
      : 0;
    const scrollOverY = clipY && typeof n.scrollHeight === 'number' && typeof n.clientHeight === 'number' && n.clientHeight > 0
      ? n.scrollHeight - n.clientHeight
      : 0;

    if (scrollOverX > clipTolPx || scrollOverY > clipTolPx) {
      hits.push({
        node: n,
        child: null,
        clipXPx: roundPx(Math.max(0, scrollOverX)),
        clipYPx: roundPx(Math.max(0, scrollOverY)),
        reason: 'scroll-overflow',
      });
    }
  }
  return hits;
}

export function detectGridRowCrushes(snapshot, opts = {}) {
  const noiseFloorPx = opts.noiseFloorPx ?? DEFAULT_AUDIT_OPTIONS.noiseFloorPx;
  const ignoreSet = opts.ignoreSet ?? null;
  const hits = [];

  for (const n of snapshot.nodes || []) {
    if (isNodeIgnored(n, ignoreSet, opts.ignoreSelectors)) continue;
    if (typeof n.gridRowTrackPx !== 'number' || n.gridRowTrackPx <= 0) continue;
    if (!n.rect) continue;
    const scrollsY = isScrollAxis(n.overflowY, n.overflow);
    const rectH = n.rect.h || 0;
    const scrollH = typeof n.scrollHeight === 'number' ? n.scrollHeight : rectH;
    const effectiveH = !scrollsY && scrollH > rectH ? scrollH : rectH;
    const excessPx = effectiveH - n.gridRowTrackPx;
    if (excessPx > noiseFloorPx) {
      hits.push({
        node: n,
        trackPx: roundPx(n.gridRowTrackPx),
        actualHeightPx: roundPx(rectH),
        scrollHeightPx: roundPx(typeof n.scrollHeight === 'number' ? n.scrollHeight : 0),
        excessPx: roundPx(excessPx),
      });
    }
  }
  return hits;
}

export function detectPeerAsymmetries(snapshot, opts = {}) {
  const peerAsymmetryPx = opts.peerAsymmetryPx ?? DEFAULT_AUDIT_OPTIONS.peerAsymmetryPx;
  const ignoreSet = opts.ignoreSet ?? null;
  const groups = new Map();

  for (const n of snapshot.nodes || []) {
    if (isNodeIgnored(n, ignoreSet, opts.ignoreSelectors)) continue;
    if (!n.peerGroup || !n.rect || n.rect.w <= 0 || n.rect.h <= 0) continue;
    const key = `${n.parentId ?? ''}::${n.peerGroup}`;
    let list = groups.get(key);
    if (!list) {
      list = [];
      groups.set(key, list);
    }
    list.push(n);
  }

  const hits = [];
  for (const members of groups.values()) {
    if (members.length < 2) continue;
    // Cluster into horizontal bands by vertical range overlap
    const sorted = members.slice().sort((a, b) => a.rect.y - b.rect.y || a.rect.x - b.rect.x);
    const bands = [];
    for (const item of sorted) {
      const top = item.rect.y;
      const bottom = item.rect.y + item.rect.h;
      let placed = false;
      for (const band of bands) {
        const overlapY = Math.min(band.maxBottom, bottom) - Math.max(band.minTop, top);
        if (overlapY > 0) {
          band.items.push(item);
          band.minTop = Math.min(band.minTop, top);
          band.maxBottom = Math.max(band.maxBottom, bottom);
          placed = true;
          break;
        }
      }
      if (!placed) {
        bands.push({ minTop: top, maxBottom: bottom, items: [item] });
      }
    }

    for (const band of bands) {
      if (band.items.length < 2) continue;
      let minItem = band.items[0];
      let maxItem = band.items[0];
      for (const item of band.items) {
        if (item.rect.h < minItem.rect.h || (item.rect.h === minItem.rect.h && item.id < minItem.id)) {
          minItem = item;
        }
        if (item.rect.h > maxItem.rect.h || (item.rect.h === maxItem.rect.h && item.id < maxItem.id)) {
          maxItem = item;
        }
      }
      const deltaPx = maxItem.rect.h - minItem.rect.h;
      if (deltaPx > peerAsymmetryPx) {
        hits.push({
          peerGroup: maxItem.peerGroup,
          maxItem,
          minItem,
          maxHeightPx: roundPx(maxItem.rect.h),
          minHeightPx: roundPx(minItem.rect.h),
          deltaPx: roundPx(deltaPx),
        });
      }
    }
  }
  return hits;
}

export function audit(snapshots, options = {}) {
  const t0 = performance.now();
  const list = !snapshots ? [] : Array.isArray(snapshots) ? snapshots : [snapshots];
  const checkOpts = normalizeAuditOptions(options);
  const opts = checkOpts;
  const ignoreSet = checkOpts.ignoreSet;
  const findings = [];
  const viewportsChecked = [];

  const minTargetPx =
    opts.minTargetPx === true
      ? 24
      : typeof opts.minTargetPx === 'number' && opts.minTargetPx > 0
        ? opts.minTargetPx
        : null;
  const forbiddenPatterns = compilePatterns(opts.forbiddenText);

  for (const snapshot of list) {
    const vpId = snapshot.viewportId || `vp-${snapshot.viewportWidthPx}`;
    viewportsChecked.push(vpId);

    // 1. HORIZONTAL_OVERFLOW
    if (isRuleEnabled('HORIZONTAL_OVERFLOW', opts.rules)) {
      for (const h of detectHorizontalOverflows(snapshot, checkOpts)) {
        const dir = h.overflowRightPx >= h.overflowLeftPx
          ? `right edge (${h.nodeRightPx}px) exceeds viewport (${h.viewportWidthPx}px) by ${h.overflowRightPx}px`
          : `left edge (${h.nodeLeftPx}px) extends past viewport by ${h.overflowLeftPx}px`;
        findings.push({
          kind: 'HORIZONTAL_OVERFLOW',
          severity: severityOf('HORIZONTAL_OVERFLOW', opts.rules),
          viewportId: vpId,
          nodeId: h.node.id,
          message: `${h.node.id} overflows horizontally: ${dir}`,
          metrics: {
            overflowRightPx: h.overflowRightPx,
            overflowLeftPx: h.overflowLeftPx,
            nodeRightPx: h.nodeRightPx,
            nodeLeftPx: h.nodeLeftPx,
            viewportWidthPx: h.viewportWidthPx,
          },
        });
      }
    }

    // 9. TEXT_OCCLUDED (before UNINTENDED_OVERLAP, which leaves the same defect to it)
    const hiddenText = isRuleEnabled('TEXT_OCCLUDED', opts.rules) ? detectHiddenText(snapshot, checkOpts) : [];
    for (const h of hiddenText) {
      const coveredPercent = Math.round((h.coveredPx / h.textPx) * 100);
      findings.push({
        kind: 'TEXT_OCCLUDED',
        severity: severityOf('TEXT_OCCLUDED', opts.rules),
        viewportId: vpId,
        nodeId: h.node.id,
        secondaryNodeId: h.cover.id,
        message: `Text of ${h.node.id} is hidden behind ${h.cover.id} (${coveredPercent}% covered)`,
        metrics: { coveredPx: h.coveredPx, textPx: h.textPx, coveredPercent },
      });
    }
    const isReportedAsHidden = hiddenText.length > 0 ? hiddenTextLookup(snapshot, hiddenText) : () => false;

    // 2. UNINTENDED_OVERLAP
    if (isRuleEnabled('UNINTENDED_OVERLAP', opts.rules)) {
      for (const h of detectSiblingOverlaps(snapshot, checkOpts)) {
        if (isReportedAsHidden(h.a, h.b)) continue;
        findings.push({
          kind: 'UNINTENDED_OVERLAP',
          severity: severityOf('UNINTENDED_OVERLAP', opts.rules),
          viewportId: vpId,
          nodeId: h.a.id,
          secondaryNodeId: h.b.id,
          message: `${h.a.id} overlaps sibling ${h.b.id} by ${h.overlapXPx}x${h.overlapYPx}px`,
          metrics: {
            overlapXPx: h.overlapXPx,
            overlapYPx: h.overlapYPx,
            overlapAreaPx: h.overlapAreaPx,
          },
        });
      }
      for (const h of detectContentSpills(snapshot, checkOpts)) {
        if (isReportedAsHidden(h.a, h.b)) continue;
        findings.push({
          kind: 'UNINTENDED_OVERLAP',
          severity: severityOf('UNINTENDED_OVERLAP', opts.rules),
          viewportId: vpId,
          nodeId: h.a.id,
          secondaryNodeId: h.b.id,
          message: `Content of ${h.a.id} and ${h.b.id} overlaps by ${h.overlapXPx}x${h.overlapYPx}px outside its container`,
          metrics: {
            overlapXPx: h.overlapXPx,
            overlapYPx: h.overlapYPx,
            overlapAreaPx: h.overlapAreaPx,
            reason: 'content-spill',
          },
        });
      }
    }

    // 4. POPOVER_CLIP (computed before CONTAINER_CLIP to prevent duplicate ancestor noise)
    const popoverRes = detectPopoverClips(snapshot, checkOpts);
    if (isRuleEnabled('POPOVER_CLIP', opts.rules)) {
      for (const h of popoverRes.hits) {
        const byLabel = h.clippedBy === 'ancestor' ? `ancestor ${h.ancestor.id}` : 'viewport bounds';
        const maxClip = Math.max(h.clipTopPx, h.clipRightPx, h.clipBottomPx, h.clipLeftPx);
        findings.push({
          kind: 'POPOVER_CLIP',
          severity: severityOf('POPOVER_CLIP', opts.rules),
          viewportId: vpId,
          nodeId: h.node.id,
          ...(h.ancestor ? { secondaryNodeId: h.ancestor.id } : {}),
          message: `Popover ${h.node.id} is clipped by ${byLabel} (max ${maxClip}px)`,
          metrics: {
            clippedBy: h.clippedBy,
            clipTopPx: h.clipTopPx,
            clipRightPx: h.clipRightPx,
            clipBottomPx: h.clipBottomPx,
            clipLeftPx: h.clipLeftPx,
          },
        });
      }
    }

    // 3. CONTAINER_CLIP
    if (isRuleEnabled('CONTAINER_CLIP', opts.rules)) {
      for (const h of detectContainerClips(snapshot, {
        ...checkOpts,
        popoverClippingAncestors: popoverRes.clippingAncestorIds,
      })) {
        const msg = h.child
          ? `Container ${h.node.id} clips child ${h.child.id} (x:${h.clipXPx}px, y:${h.clipYPx}px)`
          : `Container ${h.node.id} clips overflow content (x:${h.clipXPx}px, y:${h.clipYPx}px)`;
        findings.push({
          kind: 'CONTAINER_CLIP',
          severity: severityOf('CONTAINER_CLIP', opts.rules),
          viewportId: vpId,
          nodeId: h.node.id,
          ...(h.child ? { secondaryNodeId: h.child.id } : {}),
          message: msg,
          metrics: {
            clipXPx: h.clipXPx,
            clipYPx: h.clipYPx,
            reason: h.reason,
          },
        });
      }
    }

    // 5. GRID_ROW_CRUSH
    if (isRuleEnabled('GRID_ROW_CRUSH', opts.rules)) {
      for (const h of detectGridRowCrushes(snapshot, checkOpts)) {
        findings.push({
          kind: 'GRID_ROW_CRUSH',
          severity: severityOf('GRID_ROW_CRUSH', opts.rules),
          viewportId: vpId,
          nodeId: h.node.id,
          message: `${h.node.id} exceeds fixed ${h.trackPx}px grid row track by ${h.excessPx}px`,
          metrics: {
            trackPx: h.trackPx,
            actualHeightPx: h.actualHeightPx,
            scrollHeightPx: h.scrollHeightPx,
            excessPx: h.excessPx,
          },
        });
      }
    }

    // 6. PEER_ASYMMETRY
    if (isRuleEnabled('PEER_ASYMMETRY', opts.rules)) {
      for (const h of detectPeerAsymmetries(snapshot, checkOpts)) {
        findings.push({
          kind: 'PEER_ASYMMETRY',
          severity: severityOf('PEER_ASYMMETRY', opts.rules),
          viewportId: vpId,
          nodeId: h.maxItem.id,
          secondaryNodeId: h.minItem.id,
          message: `Peers ${h.maxItem.id} (${h.maxHeightPx}px) and ${h.minItem.id} (${h.minHeightPx}px) diverge by ${h.deltaPx}px`,
          metrics: {
            peerGroup: h.peerGroup,
            maxHeightPx: h.maxHeightPx,
            minHeightPx: h.minHeightPx,
            deltaPx: h.deltaPx,
          },
        });
      }
    }

    // 10. BROKEN_WORD
    if (isRuleEnabled('BROKEN_WORD', opts.rules)) {
      for (const n of snapshot.nodes || []) {
        if (!n.brokenWord || isNodeIgnored(n, ignoreSet, checkOpts.ignoreSelectors)) continue;
        const { word, lines } = n.brokenWord;
        findings.push({
          kind: 'BROKEN_WORD',
          severity: severityOf('BROKEN_WORD', opts.rules),
          viewportId: vpId,
          nodeId: n.id,
          message: `The word "${word}" in ${n.id} is split over ${lines} lines`,
          metrics: { word, lines, widthPx: roundPx(n.rect?.w ?? 0) },
        });
      }
    }

    // 11. SECTION_COLLAPSE
    if (isRuleEnabled('SECTION_COLLAPSE', opts.rules)) {
      for (const n of snapshot.nodes || []) {
        if (!n.isCollapsed || isNodeIgnored(n, ignoreSet, checkOpts.ignoreSelectors)) continue;
        findings.push({
          kind: 'SECTION_COLLAPSE',
          severity: severityOf('SECTION_COLLAPSE', opts.rules),
          viewportId: vpId,
          nodeId: n.id,
          message: `${n.id} has no height, so its content is missing`,
          metrics: { widthPx: roundPx(n.rect?.w ?? 0) },
        });
      }
    }

    // 7. TARGET_TOO_SMALL (opt-in)
    if (minTargetPx !== null && isRuleEnabled('TARGET_TOO_SMALL', opts.rules)) {
      for (const n of snapshot.nodes || []) {
        if (isNodeIgnored(n, ignoreSet, checkOpts.ignoreSelectors)) continue;
        if (!n.isInteractive || !n.rect) continue;
        if (n.rect.w < minTargetPx || n.rect.h < minTargetPx) {
          findings.push({
            kind: 'TARGET_TOO_SMALL',
            severity: severityOf('TARGET_TOO_SMALL', opts.rules),
            viewportId: vpId,
            nodeId: n.id,
            message: `Interactive target ${n.id} is ${roundPx(n.rect.w)}x${roundPx(n.rect.h)}px (min ${minTargetPx}px)`,
            metrics: {
              widthPx: roundPx(n.rect.w),
              heightPx: roundPx(n.rect.h),
              minTargetPx,
            },
          });
        }
      }
    }

    // 8. FORBIDDEN_TEXT (opt-in)
    if (forbiddenPatterns.length > 0 && isRuleEnabled('FORBIDDEN_TEXT', opts.rules)) {
      for (const n of snapshot.nodes || []) {
        if (isNodeIgnored(n, ignoreSet, checkOpts.ignoreSelectors)) continue;
        if (!n.textSnippet) continue;
        for (const pat of forbiddenPatterns) {
          const match = pat.test(n.textSnippet);
          if (match) {
            findings.push({
              kind: 'FORBIDDEN_TEXT',
              severity: severityOf('FORBIDDEN_TEXT', opts.rules),
              viewportId: vpId,
              nodeId: n.id,
              message: `${n.id} contains forbidden text "${match[0]}"`,
              metrics: {
                matched: match[0],
                pattern: pat.source,
                textSnippet: n.textSnippet,
              },
            });
          }
        }
      }
    }
  }

  sortFindings(findings);
  const errorCount = findings.filter((f) => f.severity === 'error').length;
  return {
    ok: errorCount === 0,
    mode: 'audit',
    durationMs: roundPx(performance.now() - t0),
    viewportsChecked,
    findings,
  };
}
