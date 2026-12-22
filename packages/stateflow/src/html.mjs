// Zero-dependency, self-contained single-file HTML visual reporter for Stateflow.
// Displays coverage metrics, driver capability tier & skipped Tier-2 rules,
// shrunk fuzz repro traces, expandable state/step timeline, and embedded/linked screenshots.

import fs from 'node:fs';
import path from 'node:path';
import { stepFailures } from './failures.mjs';

const DEFAULT_MAX_SCREENSHOT_BYTES = 5 * 1024 * 1024;

function escapeHtml(value) {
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

function pct(num, den) {
  const d = finiteNum(den, 0);
  if (d <= 0) return 100;
  return Math.max(0, Math.min(100, Math.round((finiteNum(num, 0) / d) * 100)));
}

function detectImageMime(buf, filePath) {
  if (buf.length >= 8 && buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) {
    return 'image/png';
  }
  if (buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) {
    return 'image/jpeg';
  }
  if (
    buf.length >= 12 &&
    buf[0] === 0x52 &&
    buf[1] === 0x49 &&
    buf[2] === 0x46 &&
    buf[3] === 0x46 &&
    buf[8] === 0x57 &&
    buf[9] === 0x45 &&
    buf[10] === 0x42 &&
    buf[11] === 0x50
  ) {
    return 'image/webp';
  }
  const ext = path.extname(String(filePath || '')).toLowerCase();
  if (ext === '.png') return 'image/png';
  if (ext === '.jpg' || ext === '.jpeg') return 'image/jpeg';
  if (ext === '.webp') return 'image/webp';
  return null;
}

function tryReadScreenshotDataUri(screenshotPath, maxBytes) {
  if (!screenshotPath || typeof screenshotPath !== 'string') return null;
  try {
    const st = fs.statSync(screenshotPath);
    if (!st.isFile() || st.size === 0 || st.size > maxBytes) return null;
    const buf = fs.readFileSync(screenshotPath);
    const mime = detectImageMime(buf, screenshotPath);
    if (!mime) return null;
    return `data:${mime};base64,${buf.toString('base64')}`;
  } catch {
    return null;
  }
}

function isSafeLinkHref(raw) {
  const s = String(raw ?? '').trim();
  if (!s) return false;
  // Reject control chars and dangerous URI schemes (javascript:, vbscript:, data:, etc.)
  if (/[\x00-\x1f]/.test(s)) return false;
  if (/^[a-z][a-z0-9+.-]*:/i.test(s)) {
    return /^https?:\/\//i.test(s);
  }
  return true;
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

function renderFindingsMiniTable(findings, prefix) {
  if (!Array.isArray(findings) || findings.length === 0) return '';
  const out = [];
  out.push('<div class="table-wrap"><table class="mini-table"><thead><tr>');
  out.push('<th>Viewport</th><th>Kind</th><th>Element</th><th>Message</th><th>Metrics</th>');
  out.push('</tr></thead><tbody>');
  for (const f of findings) {
    const kind = prefix ? `${prefix}:${f.kind}` : f.kind;
    const elem = f.secondaryNodeId ? `${f.nodeId} <> ${f.secondaryNodeId}` : f.nodeId || '-';
    out.push('<tr>');
    out.push(`<td><code class="nowrap">${escapeHtml(f.viewportId || '-')}</code></td>`);
    out.push(`<td><span class="badge-kind">${escapeHtml(kind || 'UNKNOWN')}</span></td>`);
    out.push(`<td><code>${escapeHtml(elem)}</code></td>`);
    out.push(`<td>${escapeHtml(f.message || '')}</td>`);
    out.push(`<td>${formatMetrics(f.metrics)}</td>`);
    out.push('</tr>');
  }
  out.push('</tbody></table></div>');
  return out.join('');
}

const STATEFLOW_CSS = `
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
.sub { color: var(--muted); font-size: 13px; word-break: break-all; }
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
.cards { display: grid; grid-template-columns: repeat(auto-fit, minmax(175px, 1fr)); gap: 12px; margin-bottom: 20px; }
.card { background: var(--surface); border: 1px solid var(--border); border-radius: 10px; padding: 14px 16px; }
.card .label { font-size: 12px; color: var(--muted); text-transform: uppercase; letter-spacing: 0.04em; }
.card .val { font-size: 22px; font-weight: 700; margin-top: 4px; }
.bar { height: 6px; background: var(--surface-2); border-radius: 999px; overflow: hidden; margin-top: 8px; }
.bar > span { display: block; height: 100%; background: var(--accent); border-radius: 999px; }
section.panel {
  background: var(--surface); border: 1px solid var(--border); border-radius: 12px; padding: 18px 20px; margin-bottom: 20px;
}
section.panel h2 { margin: 0 0 12px 0; font-size: 16px; }
.warn-box {
  background: var(--warn-bg); border: 1px solid var(--warn); border-radius: 10px; padding: 14px 16px; margin-bottom: 20px;
}
.warn-box h3 { margin: 0 0 8px 0; font-size: 14px; color: var(--warn); }
.warn-box ul { margin: 0; padding-left: 18px; font-size: 13px; }
.repro-chain { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; margin-top: 10px; }
.repro-node {
  background: var(--surface-2); border: 1px solid var(--border); border-radius: 8px; padding: 5px 10px;
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 12px;
}
.repro-edge { color: var(--warn); font-size: 12px; font-family: ui-monospace, SFMono-Regular, Menlo, monospace; }
.filters { display: flex; flex-wrap: wrap; gap: 10px; margin-bottom: 14px; align-items: center; }
.filters button, .filters input {
  background: var(--surface-2); color: var(--text); border: 1px solid var(--border); border-radius: 8px;
  padding: 6px 12px; font-size: 13px; font-family: inherit;
}
.filters button { cursor: pointer; }
.filters button[aria-pressed="true"] { background: rgba(56,189,248,0.18); border-color: var(--accent); color: #fff; font-weight: 600; }
.filters input { min-width: 220px; flex: 1; }
.run-block { margin-bottom: 18px; }
.run-header { display: flex; flex-wrap: wrap; align-items: center; gap: 10px; margin-bottom: 10px; }
.timeline { border-left: 2px solid var(--border); margin-left: 10px; padding-left: 16px; }
details.step-card {
  position: relative; background: var(--surface-2); border: 1px solid var(--border); border-radius: 10px;
  padding: 12px 14px; margin-bottom: 10px;
}
details.step-card[data-ok="false"] { border-color: rgba(239,68,68,0.55); }
details.step-card[hidden] { display: none; }
details.step-card summary {
  cursor: pointer; list-style: none; display: flex; flex-wrap: wrap; align-items: center; gap: 8px; font-size: 14px;
}
details.step-card summary::-webkit-details-marker { display: none; }
.step-body { margin-top: 12px; padding-top: 12px; border-top: 1px solid var(--border); }
.step-section { margin-bottom: 12px; }
.step-section h4 { margin: 0 0 6px 0; font-size: 13px; color: var(--muted); text-transform: uppercase; letter-spacing: 0.03em; }
.sem-list { margin: 0; padding-left: 18px; font-size: 13px; color: #fca5a5; }
.table-wrap { overflow-x: auto; }
table.mini-table { width: 100%; border-collapse: collapse; font-size: 12.5px; }
table.mini-table th, table.mini-table td { text-align: left; padding: 7px 8px; border-bottom: 1px solid var(--border); vertical-align: top; }
table.mini-table th { color: var(--muted); font-size: 11px; text-transform: uppercase; }
code { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 12px; word-break: break-all; }
.nowrap { white-space: nowrap; word-break: normal; }
.metric {
  display: inline-block; background: var(--surface); border: 1px solid var(--border);
  border-radius: 4px; padding: 1px 5px; margin: 1px 3px 1px 0; font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 11px;
}
.shot-img { max-width: 100%; max-height: 460px; border-radius: 8px; border: 1px solid var(--border); display: block; margin-top: 6px; }
.shot-link { color: var(--accent); word-break: break-all; font-size: 13px; }
footer { text-align: center; color: var(--muted); font-size: 12px; margin-top: 24px; }
`;

const STATEFLOW_CLIENT_JS = `
(function () {
  var btnAll = document.getElementById('sf-filter-all');
  var btnFail = document.getElementById('sf-filter-fail');
  var searchEl = document.getElementById('sf-filter-search');
  var cards = Array.prototype.slice.call(document.querySelectorAll('details.step-card'));
  var onlyFailed = false;

  function apply() {
    var q = searchEl ? searchEl.value.trim().toLowerCase() : '';
    cards.forEach(function (card) {
      var isOk = card.getAttribute('data-ok') === 'true';
      var blob = (card.getAttribute('data-search') || '').toLowerCase();
      var show = (!onlyFailed || !isOk) && (!q || blob.indexOf(q) !== -1);
      if (show) card.removeAttribute('hidden');
      else card.setAttribute('hidden', '');
    });
  }

  if (btnAll) {
    btnAll.addEventListener('click', function () {
      onlyFailed = false;
      btnAll.setAttribute('aria-pressed', 'true');
      if (btnFail) btnFail.setAttribute('aria-pressed', 'false');
      apply();
    });
  }
  if (btnFail) {
    btnFail.addEventListener('click', function () {
      onlyFailed = true;
      btnFail.setAttribute('aria-pressed', 'true');
      if (btnAll) btnAll.setAttribute('aria-pressed', 'false');
      apply();
    });
  }
  if (searchEl) searchEl.addEventListener('input', apply);
})();
`;

/**
 * Render a zero-dependency, self-contained single-file HTML visual report
 * for a Stateflow execution result from runStateflow().
 */
export function formatStateflowHtmlReport(result, options = {}) {
  const ir = options.ir || null;
  const embedScreenshots = options.embedScreenshots !== false;
  const maxScreenshotBytes = finiteNum(options.maxScreenshotBytes, DEFAULT_MAX_SCREENSHOT_BYTES);

  const ok = Boolean(result?.ok);
  const app = result?.app || ir?.app || 'Stateflow';
  const title = options.title || `${app} — Stateflow report`;
  const strategy = result?.strategy || 'smart';
  const platform = result?.platform || 'web';
  const tier = result?.geometryTier || 'tier2-full-layout';
  const durationMs = finiteNum(result?.durationMs, 0);
  const stats = result?.stats || {
    coveredStates: 0,
    reachableStates: 0,
    coveredTransitions: 0,
    reachableTransitions: 0,
    resetCount: 0,
  };
  const runs = Array.isArray(result?.runs) ? result.runs : [];

  // Aggregate unique skipped rules across all runs and steps
  const skippedMap = new Map();
  for (const run of runs) {
    for (const sk of run?.skippedRules || []) {
      if (sk?.rule && !skippedMap.has(sk.rule)) skippedMap.set(sk.rule, sk.reason || 'unsupported by driver tier');
    }
    for (const st of run?.steps || []) {
      for (const sk of st?.skippedRules || []) {
        if (sk?.rule && !skippedMap.has(sk.rule)) skippedMap.set(sk.rule, sk.reason || 'unsupported by driver tier');
      }
    }
  }

  const statePct = pct(stats.coveredStates, stats.reachableStates);
  const transPct = pct(stats.coveredTransitions, stats.reachableTransitions);

  const out = [];
  out.push('<!doctype html>\n<html lang="en">\n<head>\n<meta charset="utf-8" />\n');
  out.push('<meta name="viewport" content="width=device-width, initial-scale=1" />\n');
  out.push(`<title>${escapeHtml(title)}</title>\n`);
  out.push(`<style>${STATEFLOW_CSS}</style>\n</head>\n<body>\n<div class="container">\n`);

  // Header
  out.push('<header class="hero"><div>');
  out.push(
    `<h1><span>stateflow: ${escapeHtml(app)}</span> ` +
      `<span class="badge ${ok ? 'badge-pass' : 'badge-fail'}">${ok ? 'PASS' : 'FAIL'}</span> ` +
      `<span class="badge-kind">${escapeHtml(strategy)}</span> ` +
      `<span class="badge-kind">${escapeHtml(platform)} / ${escapeHtml(tier)}</span></h1>`,
  );
  const metaParts = [`Duration: ${durationMs}ms`, `Runs: ${runs.length}`];
  if (ir?.baseUrl) metaParts.push(`Base URL: ${ir.baseUrl}`);
  if (Array.isArray(ir?.viewports) && ir.viewports.length > 0) metaParts.push(`Viewports: ${ir.viewports.join(', ')}`);
  out.push(`<div class="sub">${escapeHtml(metaParts.join(' · '))}</div>`);
  out.push('</div></header>\n');

  // Coverage & counts cards
  out.push('<div class="cards">');
  out.push(
    `<div class="card"><div class="label">States Covered</div>` +
      `<div class="val">${finiteNum(stats.coveredStates)} / ${finiteNum(stats.reachableStates)} (${statePct}%)</div>` +
      `<div class="bar"><span style="width:${statePct}%"></span></div></div>`,
  );
  out.push(
    `<div class="card"><div class="label">Transitions Covered</div>` +
      `<div class="val">${finiteNum(stats.coveredTransitions)} / ${finiteNum(stats.reachableTransitions)} (${transPct}%)</div>` +
      `<div class="bar"><span style="width:${transPct}%"></span></div></div>`,
  );
  out.push(`<div class="card"><div class="label">Resets</div><div class="val">${finiteNum(stats.resetCount)}</div></div>`);
  out.push(
    `<div class="card"><div class="label">Geometry Findings</div>` +
      `<div class="val" style="color:${finiteNum(result?.totalGeometryFindings) > 0 ? 'var(--fail)' : 'var(--pass)'}">${finiteNum(result?.totalGeometryFindings)}</div></div>`,
  );
  out.push(
    `<div class="card"><div class="label">Semantic Failures</div>` +
      `<div class="val" style="color:${finiteNum(result?.totalSemanticFailures) > 0 ? 'var(--fail)' : 'var(--pass)'}">${finiteNum(result?.totalSemanticFailures)}</div></div>`,
  );
  out.push(
    `<div class="card"><div class="label">Action Failures</div>` +
      `<div class="val" style="color:${finiteNum(result?.totalActionFailures) > 0 ? 'var(--fail)' : 'var(--pass)'}">${finiteNum(result?.totalActionFailures)}</div></div>`,
  );
  out.push(`<div class="card"><div class="label">Screenshots</div><div class="val">${finiteNum(result?.screenshotsCaptured)}</div></div>`);
  out.push('</div>\n');

  // Skipped Tier-2 Rules notice
  if (skippedMap.size > 0) {
    out.push('<div class="warn-box" data-skipped-rules="1">');
    out.push(`<h3>Capability-Tier Skipped Rules (${skippedMap.size}) — ${escapeHtml(platform)} (${escapeHtml(tier)})</h3>`);
    out.push('<ul>');
    for (const [rule, reason] of skippedMap) {
      out.push(`<li><code>${escapeHtml(rule)}</code> — ${escapeHtml(reason)}</li>`);
    }
    out.push('</ul></div>\n');
  }

  // Shrunk fuzz repro trace
  if (result?.shrunkRepro && result.shrunkRepro.run) {
    const repro = result.shrunkRepro;
    const trs = Array.isArray(repro.run.transitions) ? repro.run.transitions : [];
    out.push('<section class="panel" data-shrunk-repro="1">');
    out.push(
      `<h2>Minimal Fuzz Reproducer (shrunk ${finiteNum(repro.originalLength)} &rarr; ${finiteNum(repro.shrunkLength)} steps)</h2>`,
    );
    out.push('<div class="repro-chain">');
    out.push(`<span class="repro-node">${escapeHtml(repro.run.entryState || 'Entry')}</span>`);
    for (const tr of trs) {
      out.push(`<span class="repro-edge">&mdash;[${escapeHtml(tr.variant || tr.id || 'step')}]&rarr;</span>`);
      out.push(`<span class="repro-node">${escapeHtml(tr.to || '')}</span>`);
    }
    out.push('</div></section>\n');
  }

  // Visual state/step timeline
  out.push('<section class="panel"><h2>State &amp; Step Timeline</h2>');
  out.push('<div class="filters">');
  out.push('<button type="button" id="sf-filter-all" aria-pressed="true">All steps</button>');
  out.push('<button type="button" id="sf-filter-fail" aria-pressed="false">Failed only</button>');
  out.push('<input type="search" id="sf-filter-search" placeholder="Filter by state, transition, finding..." aria-label="Search timeline" />');
  out.push('</div>');

  if (runs.length === 0) {
    out.push('<div class="sub">No runs executed.</div>');
  }

  for (const run of runs) {
    const steps = Array.isArray(run?.steps) ? run.steps : [];
    out.push('<div class="run-block">');
    out.push(
      `<div class="run-header"><span class="badge ${run.ok ? 'badge-pass' : 'badge-fail'}">${run.ok ? 'PASS' : 'FAIL'}</span>` +
        `<strong>${escapeHtml(run.name || 'run')}</strong>` +
        `<span class="sub">entry: <code>${escapeHtml(run.entryState || '-')}</code> &middot; ${steps.length} step(s) &middot; ${finiteNum(run.durationMs)}ms</span></div>`,
    );

    out.push('<div class="timeline">');
    for (let i = 0; i < steps.length; i++) {
      const st = steps[i];
      const semFails = stepFailures(st);
      const geoFails = Array.isArray(st?.audit?.findings) ? st.audit.findings : [];
      const diffFails = Array.isArray(st?.diff?.findings) ? st.diff.findings : [];
      const stepSkipped = Array.isArray(st?.skippedRules) ? st.skippedRules : [];
      const totalStepIssues = semFails.length + geoFails.length + diffFails.length;

      const searchParts = [
        run.name || '',
        st.state || '',
        st.via || '',
        ...semFails.map((s) => `${s.kind || ''} ${s.message || ''}`),
        ...geoFails.map((g) => `${g.kind || ''} ${g.nodeId || ''} ${g.message || ''}`),
        ...diffFails.map((d) => `${d.kind || ''} ${d.nodeId || ''} ${d.message || ''}`),
      ];

      out.push(
        `<details class="step-card" data-ok="${st.ok ? 'true' : 'false'}" data-search="${escapeHtml(searchParts.join(' '))}"${st.ok ? '' : ' open'}>`,
      );
      out.push('<summary>');
      out.push(`<span class="badge ${st.ok ? 'badge-pass' : 'badge-fail'}">${st.ok ? 'PASS' : 'FAIL'}</span>`);
      out.push(`<span>#${i + 1} <strong>${escapeHtml(st.state || 'unknown')}</strong></span>`);
      out.push(`<span class="sub">via <code>${escapeHtml(st.via || 'entry')}</code></span>`);
      if (totalStepIssues > 0) {
        out.push(`<span class="badge badge-fail">${totalStepIssues} issue(s)</span>`);
      }
      if (st.screenshotPath) {
        out.push('<span class="badge-kind">screenshot</span>');
      }
      out.push('</summary>');

      out.push('<div class="step-body">');
      if (totalStepIssues === 0 && stepSkipped.length === 0 && !st.screenshotPath) {
        out.push(
          `<div class="sub">All ${finiteNum(st?.semantics?.checkedCount)} semantic assertion(s) and geometry checks passed.</div>`,
        );
      }

      if (semFails.length > 0) {
        out.push(`<div class="step-section"><h4>${st.actionError ? 'Action Failure' : 'Semantic Failures'}</h4><ul class="sem-list">`);
        for (const sf of semFails) {
          out.push(`<li><span class="badge-kind">${escapeHtml(sf.kind || 'SEMANTIC')}</span> ${escapeHtml(sf.message || '')}</li>`);
        }
        out.push('</ul></div>');
      }

      if (geoFails.length > 0) {
        out.push('<div class="step-section"><h4>Geometry Audit Findings</h4>');
        out.push(renderFindingsMiniTable(geoFails, ''));
        out.push('</div>');
      }

      if (diffFails.length > 0) {
        out.push('<div class="step-section"><h4>Transition Diff Regressions</h4>');
        out.push(renderFindingsMiniTable(diffFails, 'DIFF'));
        out.push('</div>');
      }

      if (stepSkipped.length > 0) {
        out.push('<div class="step-section"><h4>Skipped Tier-2 Rules</h4><div class="sub">');
        out.push(stepSkipped.map((sk) => `<code>${escapeHtml(sk.rule)}</code>`).join(', '));
        out.push('</div></div>');
      }

      if (st.screenshotPath) {
        out.push('<div class="step-section"><h4>Screenshot</h4>');
        const dataUri = embedScreenshots ? tryReadScreenshotDataUri(st.screenshotPath, maxScreenshotBytes) : null;
        if (dataUri) {
          out.push(`<img class="shot-img" src="${dataUri}" alt="${escapeHtml(`Screenshot for ${st.state}`)}" />`);
          out.push(`<div class="sub" style="margin-top:4px;">Source: <code>${escapeHtml(st.screenshotPath)}</code></div>`);
        } else if (isSafeLinkHref(st.screenshotPath)) {
          out.push(
            `<a class="shot-link" href="${escapeHtml(st.screenshotPath)}">${escapeHtml(st.screenshotPath)}</a>`,
          );
        } else {
          out.push(`<code>${escapeHtml(st.screenshotPath)}</code>`);
        }
        out.push('</div>');
      }

      out.push('</div></details>');
    }
    out.push('</div></div>');
  }
  out.push('</section>\n');

  out.push('<footer>Generated by @spatial-check/stateflow (self-contained offline HTML report)</footer>\n');
  out.push('</div>\n');
  out.push(`<script>${STATEFLOW_CLIENT_JS}</script>\n`);
  out.push('</body>\n</html>\n');
  return out.join('');
}
