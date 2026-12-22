// Zero-dependency GitHub SARIF 2.1.0 reporter for Stateflow (runStateflow results).
// Maps geometry audit findings, transition diff regressions, and semantic assertion failures
// to SARIF 2.1.0 results annotated directly on .ui spec lines with deterministic SHA-256 fingerprints.

import { SPATIAL_SARIF_RULES } from '@spatial-check/core';
import {
  INFORMATION_URI,
  SARIF_SCHEMA_URI,
  SARIF_VERSION,
  computeSarifFingerprint,
  formatMetricsSuffix,
  normalizeArtifactUri,
  readPackageVersion,
} from '@spatial-check/core/internal';
import { stepFailures } from './failures.mjs';

const STATEFLOW_VERSION = readPackageVersion(import.meta.url);

export const STATEFLOW_SEMANTIC_SARIF_RULES = Object.freeze([
  {
    id: 'SEMANTIC_MISSING',
    name: 'SemanticElementMissing',
    shortDescription: { text: 'Expected visible semantic element or text declared with `see` was not found' },
    defaultConfiguration: { level: 'error' },
    properties: { tags: ['stateflow', 'semantics', 'accessibility'] },
  },
  {
    id: 'SEMANTIC_UNEXPECTED',
    name: 'SemanticElementUnexpected',
    shortDescription: { text: 'Forbidden semantic element or text declared with `not see` was unexpectedly visible' },
    defaultConfiguration: { level: 'error' },
    properties: { tags: ['stateflow', 'semantics', 'accessibility'] },
  },
  {
    id: 'ACTION_FAILED',
    name: 'ActionFailed',
    shortDescription: { text: 'A transition or entry action could not be performed, so its target state was never reached' },
    defaultConfiguration: { level: 'error' },
    properties: { tags: ['stateflow', 'ui-testing'] },
  },
]);

function ensureRule(rules, ruleIndexMap, ruleId) {
  if (ruleIndexMap.has(ruleId)) return ruleIndexMap.get(ruleId);
  const idx = rules.length;
  rules.push({
    id: ruleId,
    name: ruleId.replace(/[^A-Za-z0-9]+/g, ''),
    shortDescription: { text: `Stateflow check rule ${ruleId}` },
    defaultConfiguration: { level: 'error' },
    properties: { tags: ['stateflow', 'ui-testing'] },
  });
  ruleIndexMap.set(ruleId, idx);
  return idx;
}

function resolveStateLine(ir, stateName) {
  const line = ir?.states?.[stateName]?.line;
  return Number.isInteger(line) && line >= 1 ? line : 1;
}

function resolveAssertionLine(ir, stateName, assertion) {
  const st = ir?.states?.[stateName];
  if (!st || !Array.isArray(st.assertions) || !Array.isArray(st.assertionLines)) {
    return resolveStateLine(ir, stateName);
  }
  if (assertion) {
    const directIdx = st.assertions.indexOf(assertion);
    if (directIdx >= 0 && Number.isInteger(st.assertionLines[directIdx]) && st.assertionLines[directIdx] >= 1) {
      return st.assertionLines[directIdx];
    }
    const targetJson = JSON.stringify(assertion.target || null);
    for (let i = 0; i < st.assertions.length; i++) {
      const a = st.assertions[i];
      if (a && a.kind === assertion.kind && Boolean(a.negated) === Boolean(assertion.negated) && JSON.stringify(a.target || null) === targetJson) {
        if (Number.isInteger(st.assertionLines[i]) && st.assertionLines[i] >= 1) {
          return st.assertionLines[i];
        }
      }
    }
  }
  return resolveStateLine(ir, stateName);
}

function normalizeSemanticRuleId(kind) {
  if (kind === 'SEMANTIC_FORBIDDEN_VISIBLE' || kind === 'SEMANTIC_UNEXPECTED') {
    return 'SEMANTIC_UNEXPECTED';
  }
  if (kind === 'SEMANTIC_MISSING') {
    return 'SEMANTIC_MISSING';
  }
  return kind || 'SEMANTIC_MISSING';
}

/**
 * Format a Stateflow execution result from runStateflow() as a SARIF 2.1.0 JSON string.
 */
export function formatStateflowSarif(result, options = {}) {
  const ir = options.ir || null;
  const app = result?.app || ir?.app || 'stateflow';
  const fallbackSpec = `${app.toLowerCase().replace(/[^a-z0-9_-]+/g, '-') || 'spec'}.ui`;
  const artifactUri = normalizeArtifactUri(options.specPath || options.artifactUri || ir?.sourceFile, fallbackSpec);

  const rules = [
    ...SPATIAL_SARIF_RULES.map((r) => ({ ...r })),
    ...STATEFLOW_SEMANTIC_SARIF_RULES.map((r) => ({ ...r })),
  ];
  const ruleIndexMap = new Map(rules.map((r, i) => [r.id, i]));
  const results = [];

  for (const run of result?.runs || []) {
    const runName = run?.name || 'run';
    for (const st of run?.steps || []) {
      const stateName = st?.state || 'unknown';
      const via = st?.via || 'entry';
      const stateLine = resolveStateLine(ir, stateName);
      const screenshotPath = st?.screenshotPath || undefined;

      // 1. Action & semantic failures
      for (const sf of stepFailures(st)) {
        const ruleId = normalizeSemanticRuleId(sf?.kind);
        const ruleIndex = ensureRule(rules, ruleIndexMap, ruleId);
        const line = sf?.line || resolveAssertionLine(ir, stateName, sf?.assertion);
        const targetKey = sf?.action ? `${via}|${sf.action}` : sf?.assertion ? JSON.stringify(sf.assertion.target || '') : sf?.message || '';
        const hash = computeSarifFingerprint([ruleId, app, stateName, targetKey, ...(run.viewport ? [run.viewport] : [])]);

        results.push({
          ruleId,
          ruleIndex,
          level: 'error',
          message: { text: `[${stateName} via ${via}${run.viewport ? ` @ ${run.viewport}` : ''}] ${sf?.message || ruleId}` },
          locations: [
            {
              physicalLocation: {
                artifactLocation: { uri: artifactUri },
                region: { startLine: line },
              },
              logicalLocations: [
                {
                  name: stateName,
                  fullyQualifiedName: `${app}::${stateName}`,
                  kind: 'state',
                },
              ],
            },
          ],
          partialFingerprints: {
            primaryLocationLineHash: hash,
          },
          properties: {
            run: runName,
            state: stateName,
            via,
            ...(sf?.kind && sf.kind !== ruleId ? { originalKind: sf.kind } : {}),
            ...(screenshotPath ? { screenshotPath } : {}),
          },
        });
      }

      // 2. Geometry audit findings
      for (const gf of st?.audit?.findings || []) {
        const ruleId = gf?.kind || 'UNKNOWN';
        const ruleIndex = ensureRule(rules, ruleIndexMap, ruleId);
        const vp = gf?.viewportId || 'default';
        const nodeId = gf?.nodeId || 'unknown';
        const secondaryNodeId = gf?.secondaryNodeId || undefined;
        const level = gf?.severity === 'warning' ? 'warning' : 'error';
        const elem = secondaryNodeId ? `${nodeId} <> ${secondaryNodeId}` : nodeId;
        const hash = computeSarifFingerprint([ruleId, app, stateName, vp, nodeId, secondaryNodeId || '']);

        results.push({
          ruleId,
          ruleIndex,
          level,
          message: {
            text: `[${stateName} @ ${vp}] ${elem}: ${gf?.message || ruleId}${formatMetricsSuffix(gf?.metrics)}`,
          },
          locations: [
            {
              physicalLocation: {
                artifactLocation: { uri: artifactUri },
                region: { startLine: stateLine },
              },
              logicalLocations: [
                {
                  name: nodeId,
                  fullyQualifiedName: `${app}::${stateName}::${vp}::${nodeId}`,
                  kind: 'element',
                },
              ],
            },
          ],
          partialFingerprints: {
            primaryLocationLineHash: hash,
          },
          properties: {
            run: runName,
            state: stateName,
            via,
            viewportId: vp,
            nodeId,
            ...(secondaryNodeId ? { secondaryNodeId } : {}),
            ...(gf?.metrics && typeof gf.metrics === 'object' ? { metrics: gf.metrics } : {}),
            ...(screenshotPath ? { screenshotPath } : {}),
          },
        });
      }

      // 3. Transition diff() findings
      for (const df of st?.diff?.findings || []) {
        const rawKind = df?.kind || 'UNKNOWN';
        const ruleId = rawKind.startsWith('DIFF:') ? rawKind : `DIFF:${rawKind}`;
        const ruleIndex = ensureRule(rules, ruleIndexMap, ruleId);
        const vp = df?.viewportId || 'default';
        const nodeId = df?.nodeId || 'unknown';
        const secondaryNodeId = df?.secondaryNodeId || undefined;
        const level = df?.severity === 'warning' ? 'warning' : 'error';
        const elem = secondaryNodeId ? `${nodeId} <> ${secondaryNodeId}` : nodeId;
        const hash = computeSarifFingerprint([ruleId, app, stateName, vp, nodeId, secondaryNodeId || '']);

        results.push({
          ruleId,
          ruleIndex,
          level,
          message: {
            text: `[${stateName} via ${via} @ ${vp}] ${elem}: ${df?.message || ruleId}${formatMetricsSuffix(df?.metrics)}`,
          },
          locations: [
            {
              physicalLocation: {
                artifactLocation: { uri: artifactUri },
                region: { startLine: stateLine },
              },
              logicalLocations: [
                {
                  name: nodeId,
                  fullyQualifiedName: `${app}::${stateName}::${vp}::${nodeId}`,
                  kind: 'element',
                },
              ],
            },
          ],
          partialFingerprints: {
            primaryLocationLineHash: hash,
          },
          properties: {
            run: runName,
            state: stateName,
            via,
            viewportId: vp,
            nodeId,
            ...(secondaryNodeId ? { secondaryNodeId } : {}),
            ...(df?.metrics && typeof df.metrics === 'object' ? { metrics: df.metrics } : {}),
            ...(screenshotPath ? { screenshotPath } : {}),
          },
        });
      }
    }
  }

  const sarif = {
    $schema: SARIF_SCHEMA_URI,
    version: SARIF_VERSION,
    runs: [
      {
        tool: {
          driver: {
            name: options.toolName || 'stateflow',
            version: STATEFLOW_VERSION,
            informationUri: INFORMATION_URI,
            rules,
          },
        },
        results,
      },
    ],
  };

  return JSON.stringify(sarif, null, 2) + '\n';
}
