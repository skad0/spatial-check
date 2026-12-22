// Zero-dependency, self-contained single-file HTML visual reporter for spatial-check.
// Renders summary metrics, interactive viewport SVG wireframe/bounding-box overlays,
// and a filterable findings table with strict HTML escaping (XSS-safe, offline-safe).

const DEFAULT_MAX_WIREFRAME_NODES = 400;

export function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
    .replace(/`/g, '&#96;');
}

function finiteNum(n, fallback = 0) {
  return typeof n === 'number' && Number.isFinite(n) ? n : fallback;
}

function formatMetrics(metrics) {
  if (!metrics || typeof metrics !== 'object') return '';
  const parts = [];
  for (const [k, v] of Object.entries(metrics)) {
    if (v === undefined || v === null) continue;
    parts.push(`<span class="metric"><b>${escapeHtml(k)}</b>=${escapeHtml(v)}</span>`);
  }
  return parts.join(' ');
}

function clampRect(rect) {
  if (!rect || typeof rect !== 'object') return null;
  const x = finiteNum(rect.x, 0);
  const y = finiteNum(rect.y, 0);
  const w = Math.max(0, finiteNum(rect.w, 0));
  const h = Math.max(0, finiteNum(rect.h, 0));
  return { x, y, w, h };
}

function intersectRects(a, b) {
  if (!a || !b) return null;
  const x1 = Math.max(a.x, b.x);
  const y1 = Math.max(a.y, b.y);
  const x2 = Math.min(a.x + a.w, b.x + b.w);
  const y2 = Math.min(a.y + a.h, b.y + b.h);
  if (x2 <= x1 || y2 <= y1) return null;
  return { x: x1, y: y1, w: x2 - x1, h: y2 - y1 };
}

function renderViewportSvg(snapshot, findings, maxWireframeNodes, patternId) {
  const vpW = Math.max(1, finiteNum(snapshot?.viewportWidthPx, 1280));
  const vpH = Math.max(1, finiteNum(snapshot?.viewportHeightPx, 900));
  const allNodes = Array.isArray(snapshot?.nodes) ? snapshot.nodes : [];

  const primarySet = new Set();
  const secondarySet = new Set();
  const findingsByNode = new Map();

  for (const f of findings) {
    if (f.nodeId) {
      primarySet.add(f.nodeId);
      if (!findingsByNode.has(f.nodeId)) findingsByNode.set(f.nodeId, []);
      findingsByNode.get(f.nodeId).push(f);
    }
    if (f.secondaryNodeId) {
      secondarySet.add(f.secondaryNodeId);
      if (!findingsByNode.has(f.secondaryNodeId)) findingsByNode.set(f.secondaryNodeId, []);
      findingsByNode.get(f.secondaryNodeId).push(f);
    }
  }

  const nodeMap = new Map();
  for (const n of allNodes) {
    if (n && n.id) nodeMap.set(n.id, n);
  }

  // Always include failing nodes and their direct parent containers; cap background wireframe nodes
  const priorityIds = new Set([...primarySet, ...secondarySet]);
  for (const id of [...priorityIds]) {
    const n = nodeMap.get(id);
    if (n && n.parentId && nodeMap.has(n.parentId)) {
      priorityIds.add(n.parentId);
    }
  }

  const backgroundNodes = [];
  const highlightNodes = [];
  const cap = Math.max(1, finiteNum(maxWireframeNodes, DEFAULT_MAX_WIREFRAME_NODES));

  for (const n of allNodes) {
    if (!n || !n.rect) continue;
    if (primarySet.has(n.id) || secondarySet.has(n.id)) {
      highlightNodes.push(n);
    } else if (priorityIds.has(n.id) || backgroundNodes.length < cap) {
      backgroundNodes.push(n);
    }
  }

  const renderedCount = backgroundNodes.length + highlightNodes.length;
  const truncated = allNodes.length > renderedCount;

  // Compute SVG viewBox covering viewport + overflowing/failing elements
  let minX = 0;
  let minY = 0;
  let maxX = vpW;
  let maxY = vpH;

  const extendBounds = (r) => {
    if (!r) return;
    if (r.x < minX) minX = Math.max(r.x, -vpW);
    if (r.y < minY) minY = Math.max(r.y, -vpH);
    if (r.x + r.w > maxX) maxX = Math.min(r.x + r.w, vpW * 3);
    if (r.y + r.h > maxY) maxY = Math.min(r.y + r.h, vpH * 4);
  };

  for (const n of backgroundNodes) extendBounds(clampRect(n.rect));
  for (const n of highlightNodes) extendBounds(clampRect(n.rect));

  const pad = 24;
  const vbX = Math.floor(minX - pad);
  const vbY = Math.floor(minY - pad);
  const vbW = Math.ceil(maxX - minX + pad * 2);
  const vbH = Math.ceil(maxY - minY + pad * 2);

  const out = [];
  out.push('<div class="svg-wrap">');
  out.push(
    `<div class="svg-meta"><span>Viewport: <b>${escapeHtml(snapshot?.viewportId || 'unknown')}</b> (${vpW}×${vpH}px)</span>` +
      `<span>Nodes: ${allNodes.length}${truncated ? ` (rendering ${renderedCount} incl. all failing)` : ''}</span>` +
      `<span>Findings: ${findings.length}</span>` +
      (snapshot?.url ? `<span class="meta-url">URL: ${escapeHtml(snapshot.url)}</span>` : '') +
      '</div>',
  );

  out.push(
    `<svg class="wireframe-svg" viewBox="${vbX} ${vbY} ${vbW} ${vbH}" role="img" aria-label="Layout wireframe for ${escapeHtml(snapshot?.viewportId || 'viewport')}">`,
  );
  const safePatternId = String(patternId || 'sc-hatch').replace(/[^a-zA-Z0-9_-]/g, '_');
  out.push(
    '<defs>' +
      `<pattern id="${safePatternId}" width="8" height="8" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">` +
      '<line x1="0" y1="0" x2="0" y2="8" stroke="#dc2626" stroke-width="2.5" stroke-opacity="0.7" />' +
      '</pattern>' +
      '</defs>',
  );

  // Viewport boundary box
  out.push(
    `<rect x="0" y="0" width="${vpW}" height="${vpH}" fill="#ffffff" stroke="#3b82f6" stroke-width="2" stroke-dasharray="6 4" />`,
  );
  out.push(
    `<text x="6" y="-6" font-size="12" fill="#2563eb" font-family="ui-monospace,SFMono-Regular,Menlo,monospace">viewport ${vpW}×${vpH}</text>`,
  );

  // Background wireframe nodes
  for (const n of backgroundNodes) {
    const r = clampRect(n.rect);
    if (!r || (r.w === 0 && r.h === 0)) continue;
    const isParentOfFail = priorityIds.has(n.id);
    const stroke = isParentOfFail ? '#7c3aed' : '#94a3b8';
    const dash = isParentOfFail ? ' stroke-dasharray="4 3"' : '';
    const fill = isParentOfFail ? 'rgba(124,58,237,0.06)' : 'rgba(148,163,184,0.06)';
    const sw = isParentOfFail ? '1.5' : '1';
    const snippet = n.textSnippet ? ` — ${n.textSnippet.slice(0, 60)}` : '';
    const title = `${n.id || n.tag || 'node'} (${Math.round(r.x)},${Math.round(r.y)} ${Math.round(r.w)}×${Math.round(r.h)})${snippet}`;
    out.push(
      `<rect x="${r.x}" y="${r.y}" width="${r.w}" height="${r.h}" fill="${fill}" stroke="${stroke}" stroke-width="${sw}"${dash}>` +
        `<title>${escapeHtml(title)}</title></rect>`,
    );
  }

  // Highlight failing nodes
  for (const n of highlightNodes) {
    const r = clampRect(n.rect);
    if (!r) continue;
    const isPrimary = primarySet.has(n.id);
    const stroke = isPrimary ? '#dc2626' : '#d97706';
    const fill = isPrimary ? 'rgba(239,68,68,0.2)' : 'rgba(245,158,11,0.2)';
    const w = Math.max(r.w, 2);
    const h = Math.max(r.h, 2);
    const nodeFindings = findingsByNode.get(n.id) || [];
    const summary = nodeFindings.map((f) => `[${f.kind}] ${f.message}`).join(' | ');
    const snippet = n.textSnippet ? ` | text: ${n.textSnippet.slice(0, 60)}` : '';
    const title = `${n.id}: ${summary}${snippet}`;
    out.push(
      `<rect x="${r.x}" y="${r.y}" width="${w}" height="${h}" fill="${fill}" stroke="${stroke}" stroke-width="2.5">` +
        `<title>${escapeHtml(title)}</title></rect>`,
    );
  }

  // Overlay special regions: overlap intersection, overflow bands, clip boundaries
  for (const f of findings) {
    const primary = f.nodeId ? nodeMap.get(f.nodeId) : null;
    const secondary = f.secondaryNodeId ? nodeMap.get(f.secondaryNodeId) : null;
    const pr = primary ? clampRect(primary.rect) : null;
    const sr = secondary ? clampRect(secondary.rect) : null;

    if ((f.kind === 'UNINTENDED_OVERLAP' || f.kind === 'OVERLAP') && pr && sr) {
      const ix = intersectRects(pr, sr);
      if (ix) {
        out.push(
          `<rect x="${ix.x}" y="${ix.y}" width="${ix.w}" height="${ix.h}" fill="url(#${safePatternId})" stroke="#991b1b" stroke-width="2">` +
            `<title>${escapeHtml(`Overlap region (${Math.round(ix.w)}×${Math.round(ix.h)}px): ${f.nodeId} <> ${f.secondaryNodeId}`)}</title></rect>`,
        );
      }
    }

    if ((f.kind === 'HORIZONTAL_OVERFLOW' || f.kind === 'BREAKPOINT_OVERFLOW') && pr) {
      if (pr.x + pr.w > vpW) {
        const ox = Math.max(pr.x, vpW);
        const ow = Math.max(2, pr.x + pr.w - ox);
        out.push(
          `<rect x="${ox}" y="${pr.y}" width="${ow}" height="${Math.max(pr.h, 2)}" fill="url(#${safePatternId})" stroke="#b91c1c" stroke-width="2" stroke-dasharray="3 2">` +
            `<title>${escapeHtml(`Horizontal overflow beyond ${vpW}px: ${f.nodeId}`)}</title></rect>`,
        );
      } else if (pr.x < 0) {
        const ow = Math.max(2, Math.min(pr.w, -pr.x));
        out.push(
          `<rect x="${pr.x}" y="${pr.y}" width="${ow}" height="${Math.max(pr.h, 2)}" fill="url(#${safePatternId})" stroke="#b91c1c" stroke-width="2" stroke-dasharray="3 2">` +
            `<title>${escapeHtml(`Left horizontal overflow: ${f.nodeId}`)}</title></rect>`,
        );
      }
    }

    if ((f.kind === 'CONTAINER_CLIP' || f.kind === 'POPOVER_CLIP') && pr) {
      out.push(
        `<rect x="${pr.x}" y="${pr.y}" width="${Math.max(pr.w, 2)}" height="${Math.max(pr.h, 2)}" fill="none" stroke="#9333ea" stroke-width="2.5" stroke-dasharray="5 3">` +
          `<title>${escapeHtml(`Clipped region [${f.kind}]: ${f.nodeId}`)}</title></rect>`,
      );
    }
  }

  out.push('</svg>');
  out.push(
    '<div class="legend">' +
      '<span><i class="swatch sw-vp"></i>Viewport</span>' +
      '<span><i class="swatch sw-node"></i>Element</span>' +
      '<span><i class="swatch sw-fail"></i>Failing node</span>' +
      '<span><i class="swatch sw-sec"></i>Secondary node</span>' +
      '<span><i class="swatch sw-region"></i>Overlap / overflow</span>' +
      '<span><i class="swatch sw-clip"></i>Clipped boundary</span>' +
      '</div>',
  );
  out.push('</div>');
  return out.join('');
}

const SHARED_CSS = `
:root {
  --bg: #0f172a;
  --surface: #1e293b;
  --surface-2: #0b1220;
  --border: #334155;
  --text: #e2e8f0;
  --muted: #94a3b8;
  --pass: #10b981;
  --pass-bg: rgba(16,185,129,0.15);
  --fail: #ef4444;
  --fail-bg: rgba(239,68,68,0.16);
  --warn: #f59e0b;
  --warn-bg: rgba(245,158,11,0.16);
  --accent: #38bdf8;
}
* { box-sizing: border-box; }
body {
  margin: 0;
  font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif;
  background: var(--bg);
  color: var(--text);
  line-height: 1.5;
  padding: 24px;
}
.container { max-width: 1280px; margin: 0 auto; }
header.hero {
  display: flex; flex-wrap: wrap; justify-content: space-between; align-items: center; gap: 16px;
  background: var(--surface); border: 1px solid var(--border); border-radius: 12px; padding: 20px 24px;
  margin-bottom: 20px;
}
.hero h1 { margin: 0 0 6px 0; font-size: 20px; font-weight: 700; display: flex; align-items: center; gap: 10px; flex-wrap: wrap; }
.hero .sub { color: var(--muted); font-size: 13px; word-break: break-all; }
.badge {
  display: inline-block; padding: 2px 10px; border-radius: 999px; font-size: 12px; font-weight: 700; letter-spacing: 0.04em;
}
.badge-pass { background: var(--pass-bg); color: var(--pass); border: 1px solid var(--pass); }
.badge-fail { background: var(--fail-bg); color: var(--fail); border: 1px solid var(--fail); }
.badge-warn { background: var(--warn-bg); color: var(--warn); border: 1px solid var(--warn); }
.badge-kind {
  background: rgba(56,189,248,0.14); color: var(--accent); border: 1px solid rgba(56,189,248,0.35);
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 11px; padding: 2px 7px; border-radius: 6px;
}
.cards { display: grid; grid-template-columns: repeat(auto-fit, minmax(170px, 1fr)); gap: 12px; margin-bottom: 20px; }
.card { background: var(--surface); border: 1px solid var(--border); border-radius: 10px; padding: 14px 16px; }
.card .label { font-size: 12px; color: var(--muted); text-transform: uppercase; letter-spacing: 0.04em; }
.card .val { font-size: 22px; font-weight: 700; margin-top: 4px; }
section.panel {
  background: var(--surface); border: 1px solid var(--border); border-radius: 12px; padding: 18px 20px; margin-bottom: 20px;
}
section.panel h2 { margin: 0 0 14px 0; font-size: 16px; }
.tabs { display: flex; flex-wrap: wrap; gap: 8px; margin-bottom: 14px; }
.tab-btn {
  background: var(--surface-2); color: var(--text); border: 1px solid var(--border); border-radius: 8px;
  padding: 6px 12px; font-size: 13px; cursor: pointer; font-family: inherit;
}
.tab-btn[aria-selected="true"] { background: rgba(56,189,248,0.18); border-color: var(--accent); color: #fff; font-weight: 600; }
.tab-panel[hidden] { display: none; }
.svg-wrap { background: var(--surface-2); border: 1px solid var(--border); border-radius: 10px; padding: 12px; }
.svg-meta { display: flex; flex-wrap: wrap; gap: 14px; font-size: 12px; color: var(--muted); margin-bottom: 10px; }
.meta-url { word-break: break-all; }
.wireframe-svg { width: 100%; max-height: 560px; height: auto; display: block; background: #f8fafc; border-radius: 6px; }
.legend { display: flex; flex-wrap: wrap; gap: 14px; font-size: 12px; color: var(--muted); margin-top: 10px; }
.swatch { display: inline-block; width: 12px; height: 12px; border-radius: 2px; margin-right: 5px; vertical-align: middle; }
.sw-vp { border: 2px dashed #3b82f6; background: #fff; }
.sw-node { border: 1px solid #94a3b8; background: rgba(148,163,184,0.2); }
.sw-fail { border: 2px solid #dc2626; background: rgba(239,68,68,0.25); }
.sw-sec { border: 2px solid #d97706; background: rgba(245,158,11,0.25); }
.sw-region { border: 2px solid #991b1b; background: repeating-linear-gradient(45deg, #dc2626, #dc2626 2px, transparent 2px, transparent 5px); }
.sw-clip { border: 2px dashed #9333ea; background: transparent; }
.filters { display: flex; flex-wrap: wrap; gap: 10px; margin-bottom: 14px; align-items: center; }
.filters select, .filters input {
  background: var(--surface-2); color: var(--text); border: 1px solid var(--border); border-radius: 8px;
  padding: 6px 10px; font-size: 13px; font-family: inherit;
}
.filters input { min-width: 220px; flex: 1; }
.table-wrap { overflow-x: auto; }
table { width: 100%; border-collapse: collapse; font-size: 13px; }
th, td { text-align: left; padding: 9px 10px; border-bottom: 1px solid var(--border); vertical-align: top; }
th { color: var(--muted); font-weight: 600; font-size: 12px; text-transform: uppercase; letter-spacing: 0.03em; }
tr[hidden] { display: none; }
code { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 12px; word-break: break-all; }
.nowrap { white-space: nowrap; word-break: normal; }
.metric {
  display: inline-block; background: var(--surface-2); border: 1px solid var(--border);
  border-radius: 4px; padding: 1px 5px; margin: 1px 3px 1px 0; font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 11px;
}
.empty { color: var(--pass); font-weight: 600; padding: 14px; background: var(--pass-bg); border-radius: 8px; }
.step-block { border: 1px solid var(--border); border-radius: 10px; padding: 14px; margin-bottom: 12px; background: var(--surface-2); }
.step-block summary { cursor: pointer; font-weight: 600; display: flex; align-items: center; gap: 10px; flex-wrap: wrap; }
.mismatch-list { margin: 8px 0 0 0; padding-left: 18px; color: var(--fail); font-size: 13px; }
footer { text-align: center; color: var(--muted); font-size: 12px; margin-top: 24px; }
`;

const CLIENT_JS = `
(function () {
  document.querySelectorAll('[data-tabs]').forEach(function (group) {
    var buttons = group.querySelectorAll('.tab-btn');
    var panels = group.querySelectorAll('.tab-panel');
    buttons.forEach(function (btn) {
      btn.addEventListener('click', function () {
        var target = btn.getAttribute('data-target');
        buttons.forEach(function (b) { b.setAttribute('aria-selected', b === btn ? 'true' : 'false'); });
        panels.forEach(function (p) {
          if (p.id === target) p.removeAttribute('hidden');
          else p.setAttribute('hidden', '');
        });
      });
    });
  });

  var vpFilter = document.getElementById('sc-filter-vp');
  var kindFilter = document.getElementById('sc-filter-kind');
  var searchFilter = document.getElementById('sc-filter-search');
  var countEl = document.getElementById('sc-visible-count');
  var rows = Array.prototype.slice.call(document.querySelectorAll('tr[data-finding-row]'));

  function applyFilters() {
    var vp = vpFilter ? vpFilter.value : '';
    var kind = kindFilter ? kindFilter.value : '';
    var q = searchFilter ? searchFilter.value.trim().toLowerCase() : '';
    var visible = 0;
    rows.forEach(function (row) {
      var rVp = row.getAttribute('data-vp') || '';
      var rKind = row.getAttribute('data-kind') || '';
      var rSearch = (row.getAttribute('data-search') || '').toLowerCase();
      var match = (!vp || rVp === vp) && (!kind || rKind === kind) && (!q || rSearch.indexOf(q) !== -1);
      if (match) { row.removeAttribute('hidden'); visible++; }
      else { row.setAttribute('hidden', ''); }
    });
    if (countEl) countEl.textContent = visible + ' / ' + rows.length + ' shown';
  }

  if (vpFilter) vpFilter.addEventListener('change', applyFilters);
  if (kindFilter) kindFilter.addEventListener('change', applyFilters);
  if (searchFilter) searchFilter.addEventListener('input', applyFilters);
})();
`;

function renderFindingsTable(findings, includeStepCol) {
  const out = [];
  if (findings.length === 0) {
    out.push('<div class="empty">0 findings — all checked spatial invariants passed.</div>');
    return out.join('');
  }

  const vps = [...new Set(findings.map((f) => f.viewportId || '-'))].sort();
  const kinds = [...new Set(findings.map((f) => f.kind || 'UNKNOWN'))].sort();

  out.push('<div class="filters">');
  out.push('<select id="sc-filter-vp" aria-label="Filter by viewport"><option value="">All viewports</option>');
  for (const vp of vps) {
    out.push(`<option value="${escapeHtml(vp)}">${escapeHtml(vp)}</option>`);
  }
  out.push('</select>');

  out.push('<select id="sc-filter-kind" aria-label="Filter by finding kind"><option value="">All kinds</option>');
  for (const k of kinds) {
    out.push(`<option value="${escapeHtml(k)}">${escapeHtml(k)}</option>`);
  }
  out.push('</select>');

  out.push('<input id="sc-filter-search" type="search" placeholder="Filter by nodeId, message, step..." aria-label="Search findings" />');
  out.push(`<span id="sc-visible-count" class="sub">${findings.length} / ${findings.length} shown</span>`);
  out.push('</div>');

  out.push('<div class="table-wrap"><table><thead><tr>');
  if (includeStepCol) out.push('<th>Step</th>');
  out.push('<th>Viewport</th><th>Kind</th><th>Severity</th><th>Element</th><th>Message</th><th>Metrics</th>');
  out.push('</tr></thead><tbody>');

  for (const f of findings) {
    const vp = f.viewportId || '-';
    const kind = f.kind || 'UNKNOWN';
    const sev = f.severity === 'warning' ? 'warning' : 'error';
    const elem = f.secondaryNodeId ? `${f.nodeId} <> ${f.secondaryNodeId}` : f.nodeId || '-';
    const searchBlob = `${f._step || ''} ${vp} ${kind} ${elem} ${f.message || ''}`;
    out.push(
      `<tr data-finding-row="1" data-vp="${escapeHtml(vp)}" data-kind="${escapeHtml(kind)}" data-search="${escapeHtml(searchBlob)}">`,
    );
    if (includeStepCol) out.push(`<td><code class="nowrap">${escapeHtml(f._step || '-')}</code></td>`);
    out.push(`<td><code class="nowrap">${escapeHtml(vp)}</code></td>`);
    out.push(`<td><span class="badge-kind">${escapeHtml(kind)}</span></td>`);
    out.push(`<td><span class="badge ${sev === 'warning' ? 'badge-warn' : 'badge-fail'}">${escapeHtml(sev)}</span></td>`);
    out.push(`<td><code>${escapeHtml(elem)}</code></td>`);
    out.push(`<td>${escapeHtml(f.message || '')}</td>`);
    out.push(`<td>${formatMetrics(f.metrics)}</td>`);
    out.push('</tr>');
  }

  out.push('</tbody></table></div>');
  return out.join('');
}

function renderViewportTabsBlock(groupId, snapshots, findings, maxWireframeNodes) {
  const out = [];
  if (!snapshots || snapshots.length === 0) return '';

  const byVp = new Map();
  for (const f of findings) {
    const k = f.viewportId || '';
    if (!byVp.has(k)) byVp.set(k, []);
    byVp.get(k).push(f);
  }

  out.push(`<div data-tabs="${escapeHtml(groupId)}">`);
  out.push('<div class="tabs" role="tablist">');
  for (let i = 0; i < snapshots.length; i++) {
    const snap = snapshots[i];
    const vpId = snap?.viewportId || `viewport-${i + 1}`;
    const vpFindings = byVp.get(vpId) || [];
    const panelId = `${groupId}-vp-${i}`;
    out.push(
      `<button type="button" class="tab-btn" role="tab" aria-selected="${i === 0 ? 'true' : 'false'}" data-target="${escapeHtml(panelId)}">` +
        `${escapeHtml(vpId)} (${vpFindings.length})` +
        '</button>',
    );
  }
  out.push('</div>');

  for (let i = 0; i < snapshots.length; i++) {
    const snap = snapshots[i];
    const vpId = snap?.viewportId || `viewport-${i + 1}`;
    const vpFindings = byVp.get(vpId) || [];
    const panelId = `${groupId}-vp-${i}`;
    out.push(`<div class="tab-panel" id="${escapeHtml(panelId)}" role="tabpanel"${i === 0 ? '' : ' hidden'}>`);
    out.push(renderViewportSvg(snap, vpFindings, maxWireframeNodes, `sc-hatch-${groupId}-${i}`));
    out.push('</div>');
  }
  out.push('</div>');
  return out.join('');
}

/**
 * Render a zero-dependency, self-contained single-file HTML visual report
 * for a SpatialReport (audit/diff) or ReplayResult/JourneyResult.
 */
export function formatHtmlReport(report, options = {}) {
  const maxWireframeNodes = options.maxWireframeNodes ?? DEFAULT_MAX_WIREFRAME_NODES;
  const isMultiStep = Boolean(report && Array.isArray(report.steps));

  const ok = Boolean(report?.ok);
  const mode = isMultiStep ? 'replay' : report?.mode || 'audit';
  const durationMs = finiteNum(report?.durationMs, 0);

  const normalizedSnapshots = Array.isArray(options.snapshots)
    ? options.snapshots
    : options.snapshots
      ? [options.snapshots]
      : [];

  let allFindings = [];
  let viewportsChecked = [];
  const defaultTitle = isMultiStep
    ? report?.name || 'spatial-check replay'
    : normalizedSnapshots.find((s) => s?.url)?.url || `spatial-check ${mode}`;
  const title = options.title || defaultTitle;

  if (isMultiStep) {
    const vpSet = new Set();
    for (const step of report.steps) {
      const stepAudit = step?.audit;
      const stepDiff = step?.diff;
      for (const vp of stepAudit?.viewportsChecked || []) vpSet.add(vp);
      for (const vp of stepDiff?.viewportsChecked || []) vpSet.add(vp);
      for (const f of stepAudit?.findings || []) {
        allFindings.push({ ...f, _step: step.name });
      }
      for (const f of stepDiff?.findings || []) {
        allFindings.push({ ...f, kind: `DIFF:${f.kind}`, _step: step.name });
      }
    }
    viewportsChecked = [...vpSet];
  } else {
    allFindings = Array.isArray(report?.findings) ? report.findings : [];
    viewportsChecked = Array.isArray(report?.viewportsChecked) ? report.viewportsChecked : [];
  }

  const errorCount = allFindings.filter((f) => f.severity !== 'warning').length;
  const warnCount = allFindings.filter((f) => f.severity === 'warning').length;

  const out = [];
  out.push('<!doctype html>\n<html lang="en">\n<head>\n<meta charset="utf-8" />\n');
  out.push('<meta name="viewport" content="width=device-width, initial-scale=1" />\n');
  out.push(`<title>${escapeHtml(title)} — spatial-check report</title>\n`);
  out.push(`<style>${SHARED_CSS}</style>\n</head>\n<body>\n<div class="container">\n`);

  // Header
  out.push('<header class="hero"><div>');
  out.push(
    `<h1><span>spatial-check</span> <span class="badge ${ok ? 'badge-pass' : 'badge-fail'}">${ok ? 'PASS' : 'FAIL'}</span> ` +
      `<span class="badge-kind">${escapeHtml(mode)}</span></h1>`,
  );
  out.push(`<div class="sub">${escapeHtml(title)}</div>`);
  out.push('</div>');
  out.push(`<div class="sub">Viewports: ${escapeHtml(viewportsChecked.join(', ') || 'none')} &middot; ${durationMs}ms</div>`);
  out.push('</header>\n');

  // Summary cards
  out.push('<div class="cards">');
  out.push(`<div class="card"><div class="label">Status</div><div class="val" style="color:${ok ? 'var(--pass)' : 'var(--fail)'}">${ok ? 'PASS' : 'FAIL'}</div></div>`);
  out.push(`<div class="card"><div class="label">Findings</div><div class="val">${allFindings.length}</div></div>`);
  out.push(`<div class="card"><div class="label">Errors / Warnings</div><div class="val">${errorCount} / ${warnCount}</div></div>`);
  out.push(`<div class="card"><div class="label">Viewports</div><div class="val">${viewportsChecked.length}</div></div>`);
  if (isMultiStep) {
    out.push(`<div class="card"><div class="label">Steps</div><div class="val">${report.steps.length}</div></div>`);
    if (typeof report.verifiedBlobs === 'number') {
      out.push(`<div class="card"><div class="label">SHA-256 Blobs</div><div class="val">${report.verifiedBlobs}</div></div>`);
    }
  }
  out.push(`<div class="card"><div class="label">Duration</div><div class="val">${durationMs}ms</div></div>`);
  out.push('</div>\n');

  // Visual overlays
  if (isMultiStep) {
    out.push('<section class="panel"><h2>Step Wireframes &amp; Overlays</h2>');
    if (report.steps.length === 0) {
      out.push('<div class="sub">No recorded steps.</div>');
    }
    for (let idx = 0; idx < report.steps.length; idx++) {
      const step = report.steps[idx];
      const stepFindings = [
        ...(step?.audit?.findings || []),
        ...(step?.diff?.findings || []),
      ];
      const stepSnaps = Array.isArray(step?.snapshots) ? step.snapshots : [];
      out.push(`<details class="step-block"${step.ok ? '' : ' open'}>`);
      out.push(
        `<summary><span class="badge ${step.ok ? 'badge-pass' : 'badge-fail'}">${step.ok ? 'PASS' : 'FAIL'}</span>` +
          `<span>${escapeHtml(step.name || `step-${idx + 1}`)}</span>` +
          `<span class="sub">(${stepFindings.length} finding(s), ${stepSnaps.length} viewport(s))</span></summary>`,
      );
      const notes = [...(step.mismatches || []), ...(step.failures || []).map((f) => `[${f.kind}] ${f.message}`)];
      if (notes.length > 0) {
        out.push('<ul class="mismatch-list">');
        for (const note of notes) out.push(`<li>${escapeHtml(note)}</li>`);
        out.push('</ul>');
      }
      if (stepSnaps.length > 0) {
        out.push('<div style="margin-top:12px;">');
        out.push(renderViewportTabsBlock(`step-${idx}`, stepSnaps, stepFindings, maxWireframeNodes));
        out.push('</div>');
      }
      out.push('</details>');
    }
    out.push('</section>\n');
  } else if (normalizedSnapshots.length > 0) {
    out.push('<section class="panel"><h2>Viewport Wireframes &amp; Bounding-Box Overlays</h2>');
    out.push(renderViewportTabsBlock('main', normalizedSnapshots, allFindings, maxWireframeNodes));
    out.push('</section>\n');
  }

  // Findings table
  out.push('<section class="panel"><h2>Findings</h2>');
  out.push(renderFindingsTable(allFindings, isMultiStep));
  out.push('</section>\n');

  out.push('<footer>Generated by spatial-check (self-contained offline HTML report)</footer>\n');
  out.push('</div>\n');
  out.push(`<script>${CLIENT_JS}</script>\n`);
  out.push('</body>\n</html>\n');
  return out.join('');
}
