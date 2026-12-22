// Pure zero-dependency before/after spatial regression diff engine.
// Implements the Intentional vs. Coincidental Alignment Filter per INTERFACE.md.

import {
  DEFAULT_AUDIT_OPTIONS,
  detectContainerClips,
  detectContentSpills,
  detectGridRowCrushes,
  detectHorizontalOverflows,
  detectPeerAsymmetries,
  detectPopoverClips,
  detectSiblingOverlaps,
  isNodeIgnored,
  isRuleEnabled,
  roundPx,
  severityOf,
  sortFindings,
  validateRules,
} from './audit.mjs';
import { alignBefore } from './match.mjs';

export const DEFAULT_DIFF_OPTIONS = Object.freeze({
  proximityMaxPx: 96,
  perpOverlapMin: 0.25,
  alignBeforeTolPx: 2,
  alignMaxDistPx: 64,
  noiseFloorPx: 3,
  overlapFloorPx: 2,
  hiddenTextPx: DEFAULT_AUDIT_OPTIONS.hiddenTextPx,
  gapMinBeforePx: 8,
  minGapPx: 2,
  gapCollapseRatio: 0.5,
  tolerancePx: DEFAULT_AUDIT_OPTIONS.tolerancePx,
  clipTolPx: DEFAULT_AUDIT_OPTIONS.clipTolPx,
  peerAsymmetryPx: DEFAULT_AUDIT_OPTIONS.peerAsymmetryPx,
  rules: null,
  ignoreIds: null,
});

export const DIFF_KINDS = Object.freeze([
  'OVERLAP',
  'GAP_COLLAPSE',
  'ALIGNMENT_DRIFT',
  'CONTAINER_CLIP',
  'GRID_ROW_CRUSH',
  'PEER_ASYMMETRY',
  'BREAKPOINT_OVERFLOW',
  'SECTION_COLLAPSE',
]);

function normalizeSnapshots(snapshots) {
  if (!snapshots) return [];
  return Array.isArray(snapshots) ? snapshots : [snapshots];
}

function matchBeforeSnapshot(afterSnap, beforeList) {
  if (beforeList.length === 0) return null;
  const exact = beforeList.find((b) => b.viewportId && b.viewportId === afterSnap.viewportId);
  if (exact) return exact;
  let best = null;
  let bestDiff = Infinity;
  for (const b of beforeList) {
    const d = Math.abs((b.viewportWidthPx ?? 0) - (afterSnap.viewportWidthPx ?? 0));
    if (d < bestDiff) {
      bestDiff = d;
      best = b;
    }
  }
  return best;
}

function intervalOverlap(aStart, aEnd, bStart, bEnd) {
  return Math.max(0, Math.min(aEnd, bEnd) - Math.max(aStart, bStart));
}

function edgeGap(aStart, aEnd, bStart, bEnd) {
  if (bStart >= aEnd) return bStart - aEnd;
  if (aStart >= bEnd) return aStart - bEnd;
  return -(Math.min(aEnd, bEnd) - Math.max(aStart, bStart));
}

function pairKey(aId, bId) {
  return aId < bId ? `${aId}\0${bId}` : `${bId}\0${aId}`;
}

export function normalizeDiffOptions(options = {}) {
  const mapped = { ...options };
  // Accept canonical Rust DiffOptions aliases transparently
  if (mapped.maxGapProximityPx !== undefined && mapped.proximityMaxPx === undefined) mapped.proximityMaxPx = mapped.maxGapProximityPx;
  if (mapped.minPerpOverlapRatio !== undefined && mapped.perpOverlapMin === undefined) mapped.perpOverlapMin = mapped.minPerpOverlapRatio;
  if (mapped.alignBeforeTolerancePx !== undefined && mapped.alignBeforeTolPx === undefined) mapped.alignBeforeTolPx = mapped.alignBeforeTolerancePx;
  if (mapped.alignMaxDistancePx !== undefined && mapped.alignMaxDistPx === undefined) mapped.alignMaxDistPx = mapped.alignMaxDistancePx;
  if (mapped.minGapBeforePx !== undefined && mapped.gapMinBeforePx === undefined) mapped.gapMinBeforePx = mapped.minGapBeforePx;
  if (mapped.overflowTolPx !== undefined && mapped.tolerancePx === undefined) mapped.tolerancePx = mapped.overflowTolPx;
  const opts = { ...DEFAULT_DIFF_OPTIONS, ...mapped };
  validateRules(opts.rules);
  const ignoreSet = opts.ignoreIds ? new Set(opts.ignoreIds) : null;
  const ignoreSelectors = Array.isArray(opts.ignoreSelectors) ? opts.ignoreSelectors.filter(Boolean) : [];
  return { ...opts, ignoreSet, ignoreSelectors };
}

export function diff(before, after, options = {}) {
  const t0 = performance.now();
  const beforeList = normalizeSnapshots(before);
  const afterList = normalizeSnapshots(after);
  const checkOpts = normalizeDiffOptions(options);
  const opts = checkOpts;
  const ignoreSet = checkOpts.ignoreSet;
  const findings = [];
  const viewportsChecked = [];

  for (const afterSnap of afterList) {
    const vpId = afterSnap.viewportId || `vp-${afterSnap.viewportWidthPx}`;
    viewportsChecked.push(vpId);
    const matchedSnap = matchBeforeSnapshot(afterSnap, beforeList);
    if (!matchedSnap) continue;
    const beforeSnap = alignBefore(matchedSnap, afterSnap);

    // 1. OVERLAP (NEW sibling leaf overlap in after)
    if (isRuleEnabled('OVERLAP', opts.rules)) {
      const beforeOverlaps = new Set(
        detectSiblingOverlaps(beforeSnap, checkOpts).map((h) => pairKey(h.a.id, h.b.id)),
      );
      for (const h of detectSiblingOverlaps(afterSnap, checkOpts)) {
        if (!beforeOverlaps.has(pairKey(h.a.id, h.b.id))) {
          findings.push({
            kind: 'OVERLAP',
            severity: severityOf('OVERLAP', opts.rules),
            viewportId: vpId,
            nodeId: h.a.id,
            secondaryNodeId: h.b.id,
            message: `New overlap between ${h.a.id} and ${h.b.id} (${h.overlapXPx}x${h.overlapYPx}px)`,
            metrics: {
              overlapXPx: h.overlapXPx,
              overlapYPx: h.overlapYPx,
              overlapAreaPx: h.overlapAreaPx,
            },
          });
        }
      }
    }

    if (isRuleEnabled('OVERLAP', opts.rules)) {
      const known = new Set(detectContentSpills(beforeSnap, checkOpts).map((h) => pairKey(h.a.id, h.b.id)));
      for (const h of detectContentSpills(afterSnap, checkOpts)) {
        if (known.has(pairKey(h.a.id, h.b.id))) continue;
        findings.push({
          kind: 'OVERLAP',
          severity: severityOf('OVERLAP', opts.rules),
          viewportId: vpId,
          nodeId: h.a.id,
          secondaryNodeId: h.b.id,
          message: `New overlap between content of ${h.a.id} and ${h.b.id} (${h.overlapXPx}x${h.overlapYPx}px)`,
          metrics: {
            overlapXPx: h.overlapXPx,
            overlapYPx: h.overlapYPx,
            overlapAreaPx: h.overlapAreaPx,
            reason: 'content-spill',
          },
        });
      }
    }

    // Build sibling maps for GAP_COLLAPSE & ALIGNMENT_DRIFT
    const beforeById = new Map((beforeSnap.nodes || []).map((n) => [n.id, n]));
    const afterById = new Map((afterSnap.nodes || []).map((n) => [n.id, n]));

    // Group matched non-ignored, non-floating siblings sharing the same parent in BOTH snapshots
    const siblingGroups = new Map();
    for (const [id, aNode] of afterById) {
      const bNode = beforeById.get(id);
      if (!bNode) continue;
      if (isNodeIgnored(aNode, ignoreSet, checkOpts.ignoreSelectors) || isNodeIgnored(bNode, ignoreSet, checkOpts.ignoreSelectors)) continue;
      if (aNode.isFloating || bNode.isFloating || aNode.isPopover || bNode.isPopover) continue;
      const parentKey = aNode.parentId || '';
      if (parentKey !== (bNode.parentId || '')) continue;
      if (!aNode.rect || !bNode.rect || aNode.rect.w <= 0 || aNode.rect.h <= 0 || bNode.rect.w <= 0 || bNode.rect.h <= 0) {
        continue;
      }
      let list = siblingGroups.get(parentKey);
      if (!list) {
        list = [];
        siblingGroups.set(parentKey, list);
      }
      list.push({ id, before: bNode, after: aNode });
    }

    const checkGap = isRuleEnabled('GAP_COLLAPSE', opts.rules);
    const checkAlign = isRuleEnabled('ALIGNMENT_DRIFT', opts.rules);

    if (checkGap || checkAlign) {
      for (const group of siblingGroups.values()) {
        if (group.length < 2) continue;
        group.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));

        for (let i = 0; i < group.length; i++) {
          const itemA = group[i];
          const ab = itemA.before.rect;
          const aa = itemA.after.rect;

          for (let j = i + 1; j < group.length; j++) {
            const itemB = group[j];
            const bb = itemB.before.rect;
            const ba = itemB.after.rect;

            const gapXBefore = edgeGap(ab.x, ab.x + ab.w, bb.x, bb.x + bb.w);
            const gapYBefore = edgeGap(ab.y, ab.y + ab.h, bb.y, bb.y + bb.h);
            const perpYRatio = intervalOverlap(ab.y, ab.y + ab.h, bb.y, bb.y + bb.h) / Math.max(1, Math.min(ab.h, bb.h));
            const perpXRatio = intervalOverlap(ab.x, ab.x + ab.w, bb.x, bb.x + bb.w) / Math.max(1, Math.min(ab.w, bb.w));

            // 2. GAP_COLLAPSE
            if (checkGap) {
              // Horizontal neighbor gap
              if (
                gapXBefore >= opts.gapMinBeforePx &&
                gapXBefore <= opts.proximityMaxPx &&
                perpYRatio >= opts.perpOverlapMin
              ) {
                const gapXAfter = edgeGap(aa.x, aa.x + aa.w, ba.x, ba.x + ba.w);
                const dropPx = gapXBefore - gapXAfter;
                const collapsed =
                  gapXAfter >= 0 &&
                  (gapXAfter < opts.minGapPx ||
                    (dropPx > opts.noiseFloorPx && gapXAfter <= gapXBefore * (1 - opts.gapCollapseRatio)));
                if (collapsed) {
                  findings.push({
                    kind: 'GAP_COLLAPSE',
                    severity: severityOf('GAP_COLLAPSE', opts.rules),
                    viewportId: vpId,
                    nodeId: itemA.id,
                    secondaryNodeId: itemB.id,
                    message: `Horizontal gap between ${itemA.id} and ${itemB.id} collapsed from ${roundPx(gapXBefore)}px to ${roundPx(gapXAfter)}px`,
                    metrics: {
                      axis: 'x',
                      beforeGapPx: roundPx(gapXBefore),
                      afterGapPx: roundPx(gapXAfter),
                      dropPx: roundPx(dropPx),
                    },
                  });
                }
              }

              // Vertical neighbor gap
              if (
                gapYBefore >= opts.gapMinBeforePx &&
                gapYBefore <= opts.proximityMaxPx &&
                perpXRatio >= opts.perpOverlapMin
              ) {
                const gapYAfter = edgeGap(aa.y, aa.y + aa.h, ba.y, ba.y + ba.h);
                const dropPx = gapYBefore - gapYAfter;
                const collapsed =
                  gapYAfter >= 0 &&
                  (gapYAfter < opts.minGapPx ||
                    (dropPx > opts.noiseFloorPx && gapYAfter <= gapYBefore * (1 - opts.gapCollapseRatio)));
                if (collapsed) {
                  findings.push({
                    kind: 'GAP_COLLAPSE',
                    severity: severityOf('GAP_COLLAPSE', opts.rules),
                    viewportId: vpId,
                    nodeId: itemA.id,
                    secondaryNodeId: itemB.id,
                    message: `Vertical gap between ${itemA.id} and ${itemB.id} collapsed from ${roundPx(gapYBefore)}px to ${roundPx(gapYAfter)}px`,
                    metrics: {
                      axis: 'y',
                      beforeGapPx: roundPx(gapYBefore),
                      afterGapPx: roundPx(gapYAfter),
                      dropPx: roundPx(dropPx),
                    },
                  });
                }
              }
            }

            // 3. ALIGNMENT_DRIFT (Intentional vs. Coincidental Alignment Filter)
            if (checkAlign) {
              const distBefore = Math.hypot(Math.max(0, gapXBefore), Math.max(0, gapYBefore));
              // Sharing a grid line is intentional alignment at any distance.
              const sharesGridLine = (key) => typeof itemA.before[key] === 'number' && itemA.before[key] === itemB.before[key];
              const isNear = distBefore <= opts.alignMaxDistPx && distBefore <= opts.proximityMaxPx;
              if (isNear || sharesGridLine('gridCol') || sharesGridLine('gridRow')) {
                let worstDrift = null;

                // Vertically adjacent siblings: check left & right edge alignment
                if (perpXRatio >= opts.perpOverlapMin) {
                  const edges = [
                    { name: 'left', bDelta: Math.abs(ab.x - bb.x), aDelta: Math.abs(aa.x - ba.x) },
                    {
                      name: 'right',
                      bDelta: Math.abs((ab.x + ab.w) - (bb.x + bb.w)),
                      aDelta: Math.abs((aa.x + aa.w) - (ba.x + ba.w)),
                    },
                  ];
                  for (const e of edges) {
                    const drift = e.aDelta - e.bDelta;
                    if (e.bDelta <= opts.alignBeforeTolPx && e.aDelta > opts.noiseFloorPx && drift > opts.noiseFloorPx) {
                      if (!worstDrift || drift > worstDrift.drift) {
                        worstDrift = { edge: e.name, beforeDeltaPx: e.bDelta, afterDeltaPx: e.aDelta, drift };
                      }
                    }
                  }
                }

                // Horizontally adjacent siblings: check top & bottom edge alignment
                if (perpYRatio >= opts.perpOverlapMin) {
                  const edges = [
                    { name: 'top', bDelta: Math.abs(ab.y - bb.y), aDelta: Math.abs(aa.y - ba.y) },
                    {
                      name: 'bottom',
                      bDelta: Math.abs((ab.y + ab.h) - (bb.y + bb.h)),
                      aDelta: Math.abs((aa.y + aa.h) - (ba.y + ba.h)),
                    },
                  ];
                  for (const e of edges) {
                    const drift = e.aDelta - e.bDelta;
                    if (e.bDelta <= opts.alignBeforeTolPx && e.aDelta > opts.noiseFloorPx && drift > opts.noiseFloorPx) {
                      if (!worstDrift || drift > worstDrift.drift) {
                        worstDrift = { edge: e.name, beforeDeltaPx: e.bDelta, afterDeltaPx: e.aDelta, drift };
                      }
                    }
                  }
                }

                if (worstDrift) {
                  findings.push({
                    kind: 'ALIGNMENT_DRIFT',
                    severity: severityOf('ALIGNMENT_DRIFT', opts.rules),
                    viewportId: vpId,
                    nodeId: itemA.id,
                    secondaryNodeId: itemB.id,
                    message: `${worstDrift.edge} alignment between ${itemA.id} and ${itemB.id} drifted by ${roundPx(worstDrift.drift)}px (${roundPx(worstDrift.beforeDeltaPx)}px -> ${roundPx(worstDrift.afterDeltaPx)}px)`,
                    metrics: {
                      edge: worstDrift.edge,
                      beforeDeltaPx: roundPx(worstDrift.beforeDeltaPx),
                      afterDeltaPx: roundPx(worstDrift.afterDeltaPx),
                      driftPx: roundPx(worstDrift.drift),
                    },
                  });
                }
              }
            }
          }
        }
      }
    }

    // 4. CONTAINER_CLIP (NEW or worsened clip in after)
    if (isRuleEnabled('CONTAINER_CLIP', opts.rules)) {
      const beforePop = detectPopoverClips(beforeSnap, checkOpts);
      const afterPop = detectPopoverClips(afterSnap, checkOpts);
      const beforeClips = new Map(
        detectContainerClips(beforeSnap, { ...checkOpts, popoverClippingAncestors: beforePop.clippingAncestorIds })
          .map((h) => [`${h.node.id}\0${h.child ? h.child.id : ''}`, h]),
      );
      for (const h of detectContainerClips(afterSnap, {
        ...checkOpts,
        popoverClippingAncestors: afterPop.clippingAncestorIds,
      })) {
        const key = `${h.node.id}\0${h.child ? h.child.id : ''}`;
        const prev = beforeClips.get(key);
        const worsened =
          !prev ||
          (h.clipXPx > opts.clipTolPx && h.clipXPx - prev.clipXPx >= opts.noiseFloorPx) ||
          (h.clipYPx > opts.clipTolPx && h.clipYPx - prev.clipYPx >= opts.noiseFloorPx);
        if (worsened) {
          findings.push({
            kind: 'CONTAINER_CLIP',
            severity: severityOf('CONTAINER_CLIP', opts.rules),
            viewportId: vpId,
            nodeId: h.node.id,
            ...(h.child ? { secondaryNodeId: h.child.id } : {}),
            message: h.child
              ? `${prev ? 'Worsened' : 'New'} container clip: ${h.node.id} clips ${h.child.id} (x:${h.clipXPx}px, y:${h.clipYPx}px)`
              : `${prev ? 'Worsened' : 'New'} container clip on ${h.node.id} (x:${h.clipXPx}px, y:${h.clipYPx}px)`,
            metrics: {
              clipXPx: h.clipXPx,
              clipYPx: h.clipYPx,
              beforeClipXPx: prev ? prev.clipXPx : 0,
              beforeClipYPx: prev ? prev.clipYPx : 0,
              reason: h.reason,
            },
          });
        }
      }
    }

    // 5. GRID_ROW_CRUSH (NEW or worsened grid track crush in after)
    if (isRuleEnabled('GRID_ROW_CRUSH', opts.rules)) {
      const beforeCrushes = new Map(detectGridRowCrushes(beforeSnap, checkOpts).map((h) => [h.node.id, h]));
      for (const h of detectGridRowCrushes(afterSnap, checkOpts)) {
        const prev = beforeCrushes.get(h.node.id);
        if (!prev || h.excessPx - prev.excessPx >= opts.noiseFloorPx) {
          findings.push({
            kind: 'GRID_ROW_CRUSH',
            severity: severityOf('GRID_ROW_CRUSH', opts.rules),
            viewportId: vpId,
            nodeId: h.node.id,
            message: `${prev ? 'Worsened' : 'New'} grid row crush: ${h.node.id} exceeds ${h.trackPx}px track by ${h.excessPx}px`,
            metrics: {
              trackPx: h.trackPx,
              actualHeightPx: h.actualHeightPx,
              scrollHeightPx: h.scrollHeightPx,
              excessPx: h.excessPx,
              beforeExcessPx: prev ? prev.excessPx : 0,
            },
          });
        }
      }
    }

    // 6. PEER_ASYMMETRY (NEW or worsened peer height divergence in after)
    if (isRuleEnabled('PEER_ASYMMETRY', opts.rules)) {
      const beforeAsym = new Map(
        detectPeerAsymmetries(beforeSnap, checkOpts).map((h) => [
          `${h.peerGroup}\0${pairKey(h.maxItem.id, h.minItem.id)}`,
          h,
        ]),
      );
      for (const h of detectPeerAsymmetries(afterSnap, checkOpts)) {
        const key = `${h.peerGroup}\0${pairKey(h.maxItem.id, h.minItem.id)}`;
        const prev = beforeAsym.get(key);
        if (!prev || h.deltaPx - prev.deltaPx >= opts.noiseFloorPx) {
          findings.push({
            kind: 'PEER_ASYMMETRY',
            severity: severityOf('PEER_ASYMMETRY', opts.rules),
            viewportId: vpId,
            nodeId: h.maxItem.id,
            secondaryNodeId: h.minItem.id,
            message: `${prev ? 'Worsened' : 'New'} peer asymmetry: ${h.maxItem.id} (${h.maxHeightPx}px) vs ${h.minItem.id} (${h.minHeightPx}px), delta ${h.deltaPx}px`,
            metrics: {
              peerGroup: h.peerGroup,
              maxHeightPx: h.maxHeightPx,
              minHeightPx: h.minHeightPx,
              deltaPx: h.deltaPx,
              beforeDeltaPx: prev ? prev.deltaPx : 0,
            },
          });
        }
      }
    }

    // 8. SECTION_COLLAPSE (a section that had a height before)
    if (isRuleEnabled('SECTION_COLLAPSE', opts.rules)) {
      const isIgnored = (n) => isNodeIgnored(n, ignoreSet, checkOpts.ignoreSelectors);
      for (const n of afterSnap.nodes || []) {
        const prev = n.isCollapsed ? beforeById.get(n.id) : null;
        if (!prev?.rect || prev.rect.h < 1 || isIgnored(n) || isIgnored(prev)) continue;
        const beforeHeightPx = roundPx(prev.rect.h);
        findings.push({
          kind: 'SECTION_COLLAPSE',
          severity: severityOf('SECTION_COLLAPSE', opts.rules),
          viewportId: vpId,
          nodeId: n.id,
          message: `${n.id} collapsed from ${beforeHeightPx}px to no height`,
          metrics: { beforeHeightPx, widthPx: roundPx(n.rect?.w ?? 0) },
        });
      }
    }

    // 7. BREAKPOINT_OVERFLOW (NEW or worsened horizontal overflow in after)
    if (isRuleEnabled('BREAKPOINT_OVERFLOW', opts.rules)) {
      const beforeOverflows = new Map(
        detectHorizontalOverflows(beforeSnap, checkOpts).map((h) => [
          h.node.id,
          Math.max(h.overflowRightPx, h.overflowLeftPx),
        ]),
      );
      for (const h of detectHorizontalOverflows(afterSnap, checkOpts)) {
        const prevMax = beforeOverflows.get(h.node.id);
        const afterMax = Math.max(h.overflowRightPx, h.overflowLeftPx);
        if (prevMax === undefined || afterMax - prevMax >= opts.noiseFloorPx) {
          findings.push({
            kind: 'BREAKPOINT_OVERFLOW',
            severity: severityOf('BREAKPOINT_OVERFLOW', opts.rules),
            viewportId: vpId,
            nodeId: h.node.id,
            message: `${prevMax !== undefined ? 'Worsened' : 'New'} horizontal overflow on ${h.node.id} at ${vpId} (right ${h.overflowRightPx}px, left ${h.overflowLeftPx}px)`,
            metrics: {
              overflowRightPx: h.overflowRightPx,
              overflowLeftPx: h.overflowLeftPx,
              beforeOverflowPx: prevMax ?? 0,
              nodeRightPx: h.nodeRightPx,
              nodeLeftPx: h.nodeLeftPx,
              viewportWidthPx: h.viewportWidthPx,
            },
          });
        }
      }
    }
  }

  sortFindings(findings);
  const errorCount = findings.filter((f) => f.severity === 'error').length;
  return {
    ok: errorCount === 0,
    mode: 'diff',
    durationMs: roundPx(performance.now() - t0),
    viewportsChecked,
    findings,
  };
}
