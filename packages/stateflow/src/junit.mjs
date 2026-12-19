// Zero-dependency JUnit XML reporter for Stateflow (runStateflow results).
// Emits well-formed UTF-8 XML 1.0 with <testcase> per step, <failure> for geometry/diff/semantic
// issues (including screenshotPath & shrunkRepro), and <skipped> for Tier-1 skipped rules.

const INVALID_XML_CHARS_RE = /[\x00-\x08\x0B\x0C\x0E-\x1F\x7F\uFFFE\uFFFF]/g;

function escapeXml(value) {
  return String(value ?? '')
    .replace(INVALID_XML_CHARS_RE, '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function escapeXmlAttr(value) {
  return escapeXml(String(value ?? '').replace(/[\r\n\t]+/g, ' '));
}

function formatSeconds(ms) {
  const n = typeof ms === 'number' && Number.isFinite(ms) && ms >= 0 ? ms : 0;
  return (n / 1000).toFixed(3);
}

function formatShrunkReproText(shrunkRepro) {
  if (!shrunkRepro || !shrunkRepro.run) return null;
  const entry = shrunkRepro.run.entryState || 'Entry';
  const trs = Array.isArray(shrunkRepro.run.transitions) ? shrunkRepro.run.transitions : [];
  const chain = [entry, ...trs.map((t) => `${t.variant || t.id} => ${t.to}`)].join(' -> ');
  return `Minimal repro (shrunk ${shrunkRepro.originalLength} -> ${shrunkRepro.shrunkLength} steps): ${chain}`;
}

function formatGeoFailureBody(f, prefix, screenshotPath, reproLine) {
  const kind = prefix ? `${prefix}:${f.kind}` : f.kind;
  const lines = [
    `Kind: ${kind || 'UNKNOWN'}`,
    `Viewport: ${f.viewportId || '-'}`,
    `Node: ${f.nodeId || '-'}`,
  ];
  if (f.secondaryNodeId) lines.push(`SecondaryNode: ${f.secondaryNodeId}`);
  if (f.message) lines.push(`Message: ${f.message}`);
  if (f.metrics && typeof f.metrics === 'object' && Object.keys(f.metrics).length > 0) {
    lines.push(`Metrics: ${JSON.stringify(f.metrics)}`);
  }
  if (screenshotPath) lines.push(`Screenshot: ${screenshotPath}`);
  if (reproLine) lines.push(reproLine);
  return lines.join('\n');
}

function formatSemanticFailureBody(sf, screenshotPath, reproLine) {
  const lines = [
    `Kind: ${sf.kind || 'SEMANTIC_FAILURE'}`,
    `Message: ${sf.message || 'Semantic assertion failed'}`,
  ];
  if (screenshotPath) lines.push(`Screenshot: ${screenshotPath}`);
  if (reproLine) lines.push(reproLine);
  return lines.join('\n');
}

/**
 * Format a Stateflow execution result from runStateflow() as well-formed JUnit XML.
 */
export function formatStateflowJunitXml(result, options = {}) {
  const suiteName = options.suiteName || result?.app || 'stateflow';
  const runs = Array.isArray(result?.runs) ? result.runs : [];
  const totalMs = typeof result?.durationMs === 'number' && Number.isFinite(result.durationMs) ? result.durationMs : 0;
  const reproLine = formatShrunkReproText(result?.shrunkRepro);

  const cases = [];
  let tests = 0;
  let failures = 0;
  let skipped = 0;

  for (const run of runs) {
    const runName = run?.name || 'run';
    const steps = Array.isArray(run?.steps) ? run.steps : [];

    for (const st of steps) {
      tests++;
      const caseName = `${st?.state || 'unknown'} (via: ${st?.via || 'entry'})`;
      const stepMs =
        (typeof st?.audit?.durationMs === 'number' && Number.isFinite(st.audit.durationMs) ? st.audit.durationMs : 0) +
        (typeof st?.diff?.durationMs === 'number' && Number.isFinite(st.diff.durationMs) ? st.diff.durationMs : 0);

      const semFails = Array.isArray(st?.semantics?.failures) ? st.semantics.failures : [];
      const geoFails = (Array.isArray(st?.audit?.findings) ? st.audit.findings : []).filter(
        (f) => f.severity !== 'warning',
      );
      const diffFails = (Array.isArray(st?.diff?.findings) ? st.diff.findings : []).filter(
        (f) => f.severity !== 'warning',
      );

      const isFailed = !st?.ok || semFails.length > 0 || geoFails.length > 0 || diffFails.length > 0;
      if (!isFailed) {
        cases.push(
          `    <testcase classname="${escapeXmlAttr(runName)}" name="${escapeXmlAttr(caseName)}" time="${formatSeconds(stepMs)}" />`,
        );
        continue;
      }

      failures++;
      cases.push(
        `    <testcase classname="${escapeXmlAttr(runName)}" name="${escapeXmlAttr(caseName)}" time="${formatSeconds(stepMs)}">`,
      );

      let emittedFailure = false;
      for (const sf of semFails) {
        emittedFailure = true;
        const type = sf.kind || 'SEMANTIC_FAILURE';
        cases.push(
          `      <failure type="${escapeXmlAttr(type)}" message="${escapeXmlAttr(sf.message || type)}">${escapeXml(formatSemanticFailureBody(sf, st.screenshotPath, reproLine))}</failure>`,
        );
      }

      for (const gf of geoFails) {
        emittedFailure = true;
        const type = gf.kind || 'GEOMETRY_ERROR';
        const msg = `[${gf.viewportId || '-'}] ${gf.nodeId || '-'}: ${gf.message || type}`;
        cases.push(
          `      <failure type="${escapeXmlAttr(type)}" message="${escapeXmlAttr(msg)}">${escapeXml(formatGeoFailureBody(gf, '', st.screenshotPath, reproLine))}</failure>`,
        );
      }

      for (const df of diffFails) {
        emittedFailure = true;
        const type = `DIFF:${df.kind || 'REGRESSION'}`;
        const msg = `[${df.viewportId || '-'}] ${df.nodeId || '-'}: ${df.message || type}`;
        cases.push(
          `      <failure type="${escapeXmlAttr(type)}" message="${escapeXmlAttr(msg)}">${escapeXml(formatGeoFailureBody(df, 'DIFF', st.screenshotPath, reproLine))}</failure>`,
        );
      }

      if (!emittedFailure) {
        const fallbackLines = [`Step "${caseName}" failed`];
        if (st?.screenshotPath) fallbackLines.push(`Screenshot: ${st.screenshotPath}`);
        if (reproLine) fallbackLines.push(reproLine);
        cases.push(
          `      <failure type="STATEFLOW_FAILURE" message="${escapeXmlAttr(`Step failed: ${caseName}`)}">${escapeXml(fallbackLines.join('\n'))}</failure>`,
        );
      }

      cases.push('    </testcase>');
    }

    // Emit capability-tiered skipped rules (e.g. Tier-1 skipping Tier-2 rules) as explicit <skipped> testcases
    const skippedMap = new Map();
    for (const sk of run?.skippedRules || []) {
      if (sk?.rule && !skippedMap.has(sk.rule)) skippedMap.set(sk.rule, sk.reason || 'unsupported by driver tier');
    }
    for (const st of steps) {
      for (const sk of st?.skippedRules || []) {
        if (sk?.rule && !skippedMap.has(sk.rule)) skippedMap.set(sk.rule, sk.reason || 'unsupported by driver tier');
      }
    }

    for (const [rule, reason] of skippedMap) {
      tests++;
      skipped++;
      cases.push(
        `    <testcase classname="${escapeXmlAttr(runName)}" name="${escapeXmlAttr(`rule:${rule}`)}" time="0.000">`,
      );
      cases.push(`      <skipped message="${escapeXmlAttr(reason)}" />`);
      cases.push('    </testcase>');
    }
  }

  const out = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    `<testsuites name="${escapeXmlAttr(suiteName)}" tests="${tests}" failures="${failures}" errors="0" skipped="${skipped}" time="${formatSeconds(totalMs)}">`,
    `  <testsuite name="${escapeXmlAttr(suiteName)}" tests="${tests}" failures="${failures}" errors="0" skipped="${skipped}" time="${formatSeconds(totalMs)}">`,
    ...cases,
    '  </testsuite>',
    '</testsuites>\n',
  ];
  return out.join('\n');
}
