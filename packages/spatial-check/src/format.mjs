// Human-readable terminal formatter & ultra-compact LLM agent formatter.

function pad(str, width) {
  const s = String(str ?? '');
  return s.length >= width ? s : s + ' '.repeat(width - s.length);
}

/** `3 finding(s)`, or `3 finding(s), 1 of them a warning` when some do not fail the check. */
function countFindings(findings) {
  const warnings = findings.filter((f) => f.severity === 'warning').length;
  const suffix = warnings === 0 ? '' : `, ${warnings} of them ${warnings === 1 ? 'a warning' : 'warnings'}`;
  return `${findings.length} finding(s)${suffix}`;
}

export function formatReport(report) {
  if (!report) return 'spatial-check: empty report';
  const status = report.ok ? 'PASS' : 'FAIL';
  const vps = Array.isArray(report.viewportsChecked) ? report.viewportsChecked.join(', ') : '';
  const findings = Array.isArray(report.findings) ? report.findings : [];
  const header = `spatial-check [${report.mode || 'audit'}] ${status} — ${countFindings(findings)} across [${vps}] (${report.durationMs ?? 0}ms)`;

  if (findings.length === 0) {
    return header;
  }

  const rows = findings.map((f) => ({
    severity: f.severity === 'warning' ? 'warning' : 'error',
    vp: f.viewportId || '-',
    kind: f.kind,
    node: f.secondaryNodeId ? `${f.nodeId} <> ${f.secondaryNodeId}` : f.nodeId,
    msg: f.message,
  }));

  const wVp = Math.max(8, ...rows.map((r) => r.vp.length));
  const wKind = Math.max(4, ...rows.map((r) => r.kind.length));
  const wNode = Math.min(48, Math.max(7, ...rows.map((r) => r.node.length)));

  const wSev = 8;

  const sep = `${'-'.repeat(wSev)}  ${'-'.repeat(wVp)}  ${'-'.repeat(wKind)}  ${'-'.repeat(wNode)}  ${'-'.repeat(24)}`;
  const lines = [
    header,
    '',
    `${pad('SEVERITY', wSev)}  ${pad('VIEWPORT', wVp)}  ${pad('KIND', wKind)}  ${pad('ELEMENT', wNode)}  DETAILS`,
    sep,
  ];

  for (const r of rows) {
    const nodeText = r.node.length > wNode ? `${r.node.slice(0, wNode - 1)}…` : r.node;
    lines.push(`${pad(r.severity, wSev)}  ${pad(r.vp, wVp)}  ${pad(r.kind, wKind)}  ${pad(nodeText, wNode)}  ${r.msg}`);
  }

  return lines.join('\n');
}

/** Details for every failing step of a replayed recording, one block per step. */
export function formatReplayFailures(result) {
  return result.steps
    .filter((s) => !s.ok)
    .map((s) => {
      const lines = [`Step "${s.name}":`, formatReport(s.audit)];
      if (s.diff && !s.diff.ok) lines.push(formatReport(s.diff));
      for (const f of s.failures || []) lines.push(`[${f.kind}] ${f.message}`);
      for (const m of s.mismatches || []) lines.push(m);
      return lines.join('\n');
    })
    .join('\n\n');
}

export function formatCompactForAgent(report, maxFindings = 12) {
  if (!report) return JSON.stringify({ ok: false, error: 'empty report' });
  // Errors first, so that warnings never push one out of the shortened list.
  const isWarning = (f) => f.severity === 'warning';
  const found = Array.isArray(report.findings) ? report.findings : [];
  const all = [...found.filter((f) => !isWarning(f)), ...found.filter(isWarning)];
  const clipped = all.slice(0, maxFindings);
  const compact = {
    ok: Boolean(report.ok),
    mode: report.mode || 'audit',
    ms: report.durationMs ?? 0,
    vps: report.viewportsChecked || [],
    total: all.length,
    ...(all.length > clipped.length ? { truncated: all.length - clipped.length } : {}),
    findings: clipped.map((f) => ({
      k: f.kind,
      ...(isWarning(f) ? { sev: 'warning' } : {}),
      vp: f.viewportId,
      id: f.nodeId,
      ...(f.secondaryNodeId ? { id2: f.secondaryNodeId } : {}),
      m: f.metrics,
    })),
  };
  return JSON.stringify(compact);
}
