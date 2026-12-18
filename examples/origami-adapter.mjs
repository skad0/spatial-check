// Thin adapter (~50 LOC) converting origami-desktop's SpatialGraph / SpatialSnapshotPair
// into canonical spatial-check SpatialSnapshot[] for audit() and diff().

/**
 * Convert a single Origami SpatialGraph into a canonical SpatialSnapshot.
 * @param {object} graph - Origami SpatialGraph ({ breakpoint, viewportWidthPx, nodes })
 * @param {{ viewportHeightPx?: number, url?: string }} [meta]
 */
export function origamiGraphToSnapshot(graph, meta = {}) {
  const nodes = Array.isArray(graph?.nodes) ? graph.nodes : [];
  const childCounts = new Map();
  for (const n of nodes) {
    if (n.parentCompId) childCounts.set(n.parentCompId, (childCounts.get(n.parentCompId) || 0) + 1);
  }

  return {
    viewportId: graph?.breakpoint || `vp-${graph?.viewportWidthPx ?? 1280}`,
    viewportWidthPx: Math.round(graph?.viewportWidthPx ?? 1280),
    viewportHeightPx: Math.round(meta.viewportHeightPx ?? 900),
    ...(meta.url ? { url: meta.url } : {}),
    nodes: nodes.map((n) => {
      const w = n.rect?.w ?? 0;
      const h = n.rect?.h ?? 0;
      const clip = Boolean(n.overflow?.clippedByContainer);
      const ovX = Math.max(0, n.overflow?.xPx ?? 0);
      const ovY = Math.max(0, n.overflow?.yPx ?? 0);
      const kind = (n.componentType || '').toLowerCase();
      return {
        id: n.elementKey || n.compId,
        parentId: n.parentCompId ?? null,
        tag: kind || 'div',
        role: kind === 'button' ? 'button' : kind === 'link' ? 'link' : null,
        label: n.compId,
        rect: { x: n.rect?.x ?? 0, y: n.rect?.y ?? 0, w, h },
        display: 'block',
        position: 'static',
        overflow: clip ? 'hidden' : 'visible',
        overflowX: clip ? 'hidden' : 'visible',
        overflowY: clip ? 'hidden' : 'visible',
        scrollWidth: Math.round(w + ovX),
        clientWidth: Math.round(w),
        scrollHeight: Math.round(h + ovY),
        clientHeight: Math.round(h),
        isLeaf: (childCounts.get(n.compId) || 0) === 0,
        isInteractive: kind === 'button' || kind === 'link' || kind === 'input',
        isPopover: kind === 'popover' || kind === 'menu' || kind === 'dialog',
        isFloating: kind === 'popover' || kind === 'menu' || kind === 'dialog',
        ignored: false,
        peerGroup: null,
        gridRow: n.gridCell?.rowStart ?? null,
        gridCol: n.gridCell?.colStart ?? null,
        gridRowTrackPx: null,
        textSnippet: '',
      };
    }),
  };
}

/**
 * Convert an Origami SpatialSnapshotPair ({ desktop, mobile, extra?, graphs? }) to SpatialSnapshot[].
 */
export function origamiPairToSnapshots(pair, meta = {}) {
  const list = Array.isArray(pair?.graphs) && pair.graphs.length > 0
    ? pair.graphs
    : [pair?.desktop, ...(pair?.extra || []), pair?.mobile].filter(Boolean);
  return list.map((g) => origamiGraphToSnapshot(g, meta));
}
