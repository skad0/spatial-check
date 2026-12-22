// Zero-dependency JUnit XML reporter for spatial-check (audit, diff, replay).
// Emits well-formed UTF-8 XML 1.0 with strict entity & control-character sanitization.

// XML 1.0 forbids C0 control chars except TAB (0x09), LF (0x0A), CR (0x0D), plus 0x7F and U+FFFE/U+FFFF.
const INVALID_XML_CHARS_RE = /[\x00-\x08\x0B\x0C\x0E-\x1F\x7F\uFFFE\uFFFF]/g;

export function escapeXml(value) {
  return String(value ?? '')
    .replace(INVALID_XML_CHARS_RE, '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

export function escapeXmlAttr(value) {
  return escapeXml(String(value ?? '').replace(/[\r\n\t]+/g, ' '));
}

function formatSeconds(ms) {
  const n = typeof ms === 'number' && Number.isFinite(ms) && ms >= 0 ? ms : 0;
  return (n / 1000).toFixed(3);
}

function formatFindingBody(f, prefix = '') {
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
  return lines.join('\n');
}

function buildSuiteForReport(report, suiteName, classname, extraDiffReport = null, extraMismatches = null, recordedFailures = null) {
  const auditFindings = Array.isArray(report?.findings) ? report.findings : [];
  const diffFindings = Array.isArray(extraDiffReport?.findings) ? extraDiffReport.findings : [];

  const vpOrder = [];
  const vpSet = new Set();
  const addVp = (vp) => {
    const id = vp || 'default';
    if (!vpSet.has(id)) {
      vpSet.add(id);
      vpOrder.push(id);
    }
  };

  for (const vp of report?.viewportsChecked || []) addVp(vp);
  for (const vp of extraDiffReport?.viewportsChecked || []) addVp(vp);
  for (const f of auditFindings) addVp(f.viewportId);
  for (const f of diffFindings) addVp(f.viewportId);

  const findingsByVp = new Map();
  for (const vp of vpOrder) findingsByVp.set(vp, []);
  for (const f of auditFindings) {
    findingsByVp.get(f.viewportId || 'default').push({ finding: f, prefix: '' });
  }
  for (const f of diffFindings) {
    findingsByVp.get(f.viewportId || 'default').push({ finding: f, prefix: 'DIFF' });
  }

  const totalMs =
    (typeof report?.durationMs === 'number' && Number.isFinite(report.durationMs) ? report.durationMs : 0) +
    (typeof extraDiffReport?.durationMs === 'number' && Number.isFinite(extraDiffReport.durationMs)
      ? extraDiffReport.durationMs
      : 0);
  const perVpMs = vpOrder.length > 0 ? totalMs / vpOrder.length : totalMs;

  const caseXml = [];
  let tests = 0;
  let failures = 0;

  for (const vp of vpOrder) {
    tests++;
    const items = findingsByVp.get(vp) || [];
    const errorItems = items.filter((it) => it.finding.severity !== 'warning');
    const failed = errorItems.length > 0;
    if (failed) failures++;

    if (!failed) {
      caseXml.push(
        `    <testcase classname="${escapeXmlAttr(classname)}" name="${escapeXmlAttr(vp)}" time="${formatSeconds(perVpMs)}" />`,
      );
    } else {
      caseXml.push(
        `    <testcase classname="${escapeXmlAttr(classname)}" name="${escapeXmlAttr(vp)}" time="${formatSeconds(perVpMs)}">`,
      );
      for (const { finding, prefix } of errorItems) {
        const type = prefix ? `${prefix}:${finding.kind}` : finding.kind || 'SPATIAL_ERROR';
        const msg = `${finding.nodeId || '-'}: ${finding.message || type}`;
        caseXml.push(
          `      <failure type="${escapeXmlAttr(type)}" message="${escapeXmlAttr(msg)}">${escapeXml(formatFindingBody(finding, prefix))}</failure>`,
        );
      }
      caseXml.push('    </testcase>');
    }
  }

  if (Array.isArray(extraMismatches) && extraMismatches.length > 0) {
    tests++;
    failures++;
    caseXml.push(
      `    <testcase classname="${escapeXmlAttr(classname)}" name="expectedFindings" time="0.000">`,
    );
    caseXml.push(
      `      <failure type="EXPECTED_FINDINGS_MISMATCH" message="${escapeXmlAttr(`${extraMismatches.length} expectedFindings mismatch(es)`)}">${escapeXml(extraMismatches.join('\n'))}</failure>`,
    );
    caseXml.push('    </testcase>');
  }

  if (Array.isArray(recordedFailures) && recordedFailures.length > 0) {
    tests++;
    failures++;
    caseXml.push(`    <testcase classname="${escapeXmlAttr(classname)}" name="recordedFailures" time="0.000">`);
    for (const f of recordedFailures) {
      caseXml.push(
        `      <failure type="${escapeXmlAttr(f.kind)}" message="${escapeXmlAttr(f.message)}">${escapeXml(f.message)}</failure>`,
      );
    }
    caseXml.push('    </testcase>');
  }

  const out = [];
  out.push(
    `  <testsuite name="${escapeXmlAttr(suiteName)}" tests="${tests}" failures="${failures}" errors="0" skipped="0" time="${formatSeconds(totalMs)}">`,
  );
  for (const line of caseXml) out.push(line);
  out.push('  </testsuite>');
  return { xml: out.join('\n'), tests, failures, skipped: 0, durationMs: totalMs };
}

/**
 * Format a SpatialReport (audit/diff) or ReplayResult/JourneyResult as well-formed JUnit XML.
 */
export function formatJunitXml(report, options = {}) {
  const isMultiStep = Boolean(report && Array.isArray(report.steps));
  const suites = [];

  if (isMultiStep) {
    const baseName = options.suiteName || report.name || 'spatial-check-replay';
    for (let i = 0; i < report.steps.length; i++) {
      const step = report.steps[i];
      const stepName = step?.name || `step-${i + 1}`;
      const suite = buildSuiteForReport(
        step?.audit || { viewportsChecked: [], findings: [], durationMs: 0 },
        `${baseName}:${stepName}`,
        baseName,
        step?.diff || null,
        step?.mismatches || null,
        step?.failures || null,
      );
      suites.push(suite);
    }
  } else {
    const mode = report?.mode || 'audit';
    const suiteName = options.suiteName || `spatial-check:${mode}`;
    suites.push(buildSuiteForReport(report || { viewportsChecked: [], findings: [], durationMs: 0 }, suiteName, suiteName));
  }

  const totalTests = suites.reduce((s, x) => s + x.tests, 0);
  const totalFailures = suites.reduce((s, x) => s + x.failures, 0);
  const totalSkipped = suites.reduce((s, x) => s + x.skipped, 0);
  const totalMs =
    typeof report?.durationMs === 'number' && Number.isFinite(report.durationMs)
      ? report.durationMs
      : suites.reduce((s, x) => s + x.durationMs, 0);

  const rootName = options.suiteName || (isMultiStep ? report?.name || 'spatial-check-replay' : `spatial-check:${report?.mode || 'audit'}`);
  const out = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    `<testsuites name="${escapeXmlAttr(rootName)}" tests="${totalTests}" failures="${totalFailures}" errors="0" skipped="${totalSkipped}" time="${formatSeconds(totalMs)}">`,
  ];
  for (const suite of suites) out.push(suite.xml);
  out.push('</testsuites>\n');
  return out.join('\n');
}
