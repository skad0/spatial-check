// Mermaid stateDiagram-v2 exporter for canonical StateGraphIR.

function escapeLabel(str) {
  return String(str ?? '')
    .replace(/"/g, "'")
    .replace(/\n/g, ' ');
}

export function exportMermaid(ir) {
  const lines = ['stateDiagram-v2'];
  if (ir.app) {
    lines.push(`  %% app: ${escapeLabel(ir.app)} @ [${(ir.viewports || []).join(', ')}]`);
  }

  for (const entry of ir.entryStates || []) {
    lines.push(`  [*] --> ${entry}`);
  }

  for (const st of Object.values(ir.states || {})) {
    const badges = [];
    if (st.captureScreenshot) badges.push('screenshot');
    if (st.diffRules && st.diffRules.length > 0) badges.push(`keep:${st.diffRules.length}`);
    if (badges.length > 0) {
      lines.push(`  ${st.name} : ${st.name} (${badges.join(', ')})`);
    }
  }

  for (const tr of ir.transitions || []) {
    lines.push(`  ${tr.from} --> ${tr.to} : ${escapeLabel(tr.variant)}`);
  }

  return lines.join('\n') + '\n';
}
