// Human-readable terminal formatter & ultra-compact LLM agent formatter.

function pad(str, width) {
  const s = String(str ?? '');
  return s.length >= width ? s : s + ' '.repeat(width - s.length);
}

export function formatReport(report) {
  if (!report) return 'spatial-check: empty report';
  const status = report.ok ? 'PASS' : 'FAIL';
  const vps = Array.isArray(report.viewportsChecked) ? report.viewportsChecked.join(', ') : '';
  const count = Array.isArray(report.findings) ? report.findings.length : 0;
  const header = `spatial-check [${report.mode || 'audit'}] ${status} — ${count} finding(s) across [${vps}] (${report.durationMs ?? 0}ms)`;

  if (count === 0) {
    return header;
  }

  const rows = report.findings.map((f) => ({
    vp: f.viewportId || '-',
    kind: f.kind,
    node: f.secondaryNodeId ? `${f.nodeId} <> ${f.secondaryNodeId}` : f.nodeId,
    msg: f.message,
  }));

  const wVp = Math.max(8, ...rows.map((r) => r.vp.length));
  const wKind = Math.max(4, ...rows.map((r) => r.kind.length));
  const wNode = Math.min(48, Math.max(7, ...rows.map((r) => r.node.length)));

  const sep = `${'-'.repeat(wVp)}  ${'-'.repeat(wKind)}  ${'-'.repeat(wNode)}  ${'-'.repeat(24)}`;
  const lines = [
    header,
    '',
    `${pad('VIEWPORT', wVp)}  ${pad('KIND', wKind)}  ${pad('ELEMENT', wNode)}  DETAILS`,
    sep,
  ];

  for (const r of rows) {
    const nodeText = r.node.length > wNode ? `${r.node.slice(0, wNode - 1)}…` : r.node;
    lines.push(`${pad(r.vp, wVp)}  ${pad(r.kind, wKind)}  ${pad(nodeText, wNode)}  ${r.msg}`);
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
  const all = Array.isArray(report.findings) ? report.findings : [];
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
      vp: f.viewportId,
      id: f.nodeId,
      ...(f.secondaryNodeId ? { id2: f.secondaryNodeId } : {}),
      m: f.metrics,
    })),
  };
  return JSON.stringify(compact);
}
