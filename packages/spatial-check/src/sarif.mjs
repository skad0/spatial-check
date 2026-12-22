// Zero-dependency GitHub SARIF 2.1.0 reporter for spatial-check (audit, diff, replay).
// Conforms to SARIF v2.1.0 with full rule metadata, deterministic SHA-256 partialFingerprints,
// physical & logical locations, and structured finding properties for GitHub Code Scanning.

import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

export const SARIF_SCHEMA_URI = 'https://json.schemastore.org/sarif-2.1.0.json';
export const SARIF_VERSION = '2.1.0';
const INFORMATION_URI = 'https://github.com/skad0/spatial-check';

function readPackageVersion() {
  try {
    const pkgUrl = new URL('../package.json', import.meta.url);
    const pkg = JSON.parse(fs.readFileSync(pkgUrl, 'utf8'));
    return typeof pkg.version === 'string' && pkg.version ? pkg.version : '0.0.0';
  } catch {
    return '0.0.0';
  }
}

const CORE_VERSION = readPackageVersion();

export const SPATIAL_SARIF_RULES = Object.freeze([
  // 8 single-state audit() rules
  {
    id: 'HORIZONTAL_OVERFLOW',
    name: 'HorizontalOverflow',
    shortDescription: { text: 'Visible element extends beyond horizontal viewport bounds' },
    defaultConfiguration: { level: 'error' },
    properties: { tags: ['layout', 'geometry', 'responsive'] },
  },
  {
    id: 'UNINTENDED_OVERLAP',
    name: 'UnintendedOverlap',
    shortDescription: { text: 'Two non-floating sibling elements intersect unexpectedly' },
    defaultConfiguration: { level: 'error' },
    properties: { tags: ['layout', 'geometry', 'overlap'] },
  },
  {
    id: 'CONTAINER_CLIP',
    name: 'ContainerClip',
    shortDescription: { text: 'Content is clipped inside an overflow:hidden or overflow:clip container' },
    defaultConfiguration: { level: 'error' },
    properties: { tags: ['layout', 'geometry', 'clipping'] },
  },
  {
    id: 'POPOVER_CLIP',
    name: 'PopoverClip',
    shortDescription: { text: 'Open popover, menu, dialog, or tooltip is clipped by viewport or ancestor' },
    defaultConfiguration: { level: 'error' },
    properties: { tags: ['layout', 'geometry', 'popover'] },
  },
  {
    id: 'GRID_ROW_CRUSH',
    name: 'GridRowCrush',
    shortDescription: { text: 'Grid item height exceeds its fixed pixel CSS grid row track' },
    defaultConfiguration: { level: 'error' },
    properties: { tags: ['layout', 'geometry', 'grid'] },
  },
  {
    id: 'PEER_ASYMMETRY',
    name: 'PeerAsymmetry',
    shortDescription: { text: 'Sibling items in the same peer group and horizontal band diverge in height' },
    defaultConfiguration: { level: 'error' },
    properties: { tags: ['layout', 'geometry', 'alignment'] },
  },
  {
    id: 'TARGET_TOO_SMALL',
    name: 'TargetTooSmall',
    shortDescription: { text: 'Interactive tap/click target is smaller than the configured minimum size' },
    defaultConfiguration: { level: 'error' },
    properties: { tags: ['layout', 'accessibility', 'touch-target'] },
  },
  {
    id: 'FORBIDDEN_TEXT',
    name: 'ForbiddenText',
    shortDescription: { text: 'Visible UI text matched a forbidden pattern (e.g. raw token or internal ID)' },
    defaultConfiguration: { level: 'error' },
    properties: { tags: ['content', 'ui-integrity'] },
  },
  // 7 regression diff() rules
  {
    id: 'DIFF:OVERLAP',
    name: 'DiffOverlapRegression',
    shortDescription: { text: 'New or worsened sibling element overlap introduced relative to baseline' },
    defaultConfiguration: { level: 'error' },
    properties: { tags: ['layout', 'regression', 'diff'] },
  },
  {
    id: 'DIFF:GAP_COLLAPSE',
    name: 'DiffGapCollapseRegression',
    shortDescription: { text: 'Intentional spacing gap between sibling elements collapsed relative to baseline' },
    defaultConfiguration: { level: 'error' },
    properties: { tags: ['layout', 'regression', 'diff'] },
  },
  {
    id: 'DIFF:ALIGNMENT_DRIFT',
    name: 'DiffAlignmentDriftRegression',
    shortDescription: { text: 'Previously aligned sibling elements drifted out of alignment' },
    defaultConfiguration: { level: 'error' },
    properties: { tags: ['layout', 'regression', 'diff'] },
  },
  {
    id: 'DIFF:CONTAINER_CLIP',
    name: 'DiffContainerClipRegression',
    shortDescription: { text: 'New or worsened container clipping introduced relative to baseline' },
    defaultConfiguration: { level: 'error' },
    properties: { tags: ['layout', 'regression', 'diff'] },
  },
  {
    id: 'DIFF:GRID_ROW_CRUSH',
    name: 'DiffGridRowCrushRegression',
    shortDescription: { text: 'New or worsened CSS grid row track crush introduced relative to baseline' },
    defaultConfiguration: { level: 'error' },
    properties: { tags: ['layout', 'regression', 'diff'] },
  },
  {
    id: 'DIFF:PEER_ASYMMETRY',
    name: 'DiffPeerAsymmetryRegression',
    shortDescription: { text: 'New or worsened peer-group height asymmetry introduced relative to baseline' },
    defaultConfiguration: { level: 'error' },
    properties: { tags: ['layout', 'regression', 'diff'] },
  },
  {
    id: 'DIFF:BREAKPOINT_OVERFLOW',
    name: 'DiffBreakpointOverflowRegression',
    shortDescription: { text: 'New or worsened horizontal overflow at a viewport breakpoint' },
    defaultConfiguration: { level: 'error' },
    properties: { tags: ['layout', 'regression', 'diff'] },
  },
  // Replay assertion mismatch rule
  {
    id: 'EXPECTED_FINDINGS_MISMATCH',
    name: 'ExpectedFindingsMismatch',
    shortDescription: { text: 'Replayed recording findings diverged from expectedFindings specification' },
    defaultConfiguration: { level: 'error' },
    properties: { tags: ['replay', 'regression'] },
  },
]);

export function computeSarifFingerprint(parts) {
  const canonical = parts.map((p) => String(p ?? '')).join('\0');
  return crypto.createHash('sha256').update(canonical, 'utf8').digest('hex');
}

export function normalizeArtifactUri(rawUri, fallback = 'spatial-check.json') {
  if (!rawUri || typeof rawUri !== 'string') return fallback;
  const trimmed = rawUri.trim();
  if (!trimmed) return fallback;
  if (/^https?:\/\//i.test(trimmed)) return trimmed;
  // Convert absolute paths inside cwd to clean repo-relative POSIX URIs for GitHub Code Scanning
  try {
    const abs = path.isAbsolute(trimmed) ? trimmed : path.resolve(trimmed);
    const rel = path.relative(process.cwd(), abs);
    if (rel && !rel.startsWith('..') && !path.isAbsolute(rel)) {
      return rel.split(path.sep).join('/');
    }
  } catch {
    // fall back to posix-normalized raw string
  }
  return trimmed.replace(/\\/g, '/').replace(/^\/+/, '') || fallback;
}

function formatMetricsSuffix(metrics) {
  if (!metrics || typeof metrics !== 'object') return '';
  const entries = Object.entries(metrics).filter(([, v]) => v !== undefined && v !== null);
  if (entries.length === 0) return '';
  return ` (${entries.map(([k, v]) => `${k}=${v}`).join(', ')})`;
}

function mapSeverityToLevel(severity) {
  if (severity === 'warning') return 'warning';
  if (severity === 'note') return 'note';
  return 'error';
}

function ensureRule(rules, ruleIndexMap, ruleId) {
  if (ruleIndexMap.has(ruleId)) return ruleIndexMap.get(ruleId);
  const idx = rules.length;
  rules.push({
    id: ruleId,
    name: ruleId.replace(/[^A-Za-z0-9]+/g, ''),
    shortDescription: { text: `Spatial check rule ${ruleId}` },
    defaultConfiguration: { level: 'error' },
    properties: { tags: ['layout', 'geometry'] },
  });
  ruleIndexMap.set(ruleId, idx);
  return idx;
}

function buildFindingResult(finding, { isDiff, stepName, artifactUri, rules, ruleIndexMap }) {
  const rawKind = finding?.kind || 'UNKNOWN';
  const ruleId = isDiff && !rawKind.startsWith('DIFF:') ? `DIFF:${rawKind}` : rawKind;
  const ruleIndex = ensureRule(rules, ruleIndexMap, ruleId);
  const vp = finding?.viewportId || 'default';
  const nodeId = finding?.nodeId || 'unknown';
  const secondaryNodeId = finding?.secondaryNodeId || undefined;
  const level = mapSeverityToLevel(finding?.severity);

  const prefix = stepName ? `[${stepName} @ ${vp}] ` : `[${vp}] `;
  const elem = secondaryNodeId ? `${nodeId} <> ${secondaryNodeId}` : nodeId;
  const text = `${prefix}${elem}: ${finding?.message || ruleId}${formatMetricsSuffix(finding?.metrics)}`;

  const fqnParts = [stepName, vp, nodeId].filter(Boolean);
  const hash = computeSarifFingerprint([ruleId, stepName || '', vp, nodeId, secondaryNodeId || '']);

  const properties = {
    viewportId: vp,
    nodeId,
    ...(secondaryNodeId ? { secondaryNodeId } : {}),
    ...(stepName ? { step: stepName } : {}),
    ...(finding?.metrics && typeof finding.metrics === 'object' ? { metrics: finding.metrics } : {}),
  };

  return {
    ruleId,
    ruleIndex,
    level,
    message: { text },
    locations: [
      {
        physicalLocation: {
          artifactLocation: { uri: artifactUri },
          region: { startLine: 1 },
        },
        logicalLocations: [
          {
            name: nodeId,
            fullyQualifiedName: fqnParts.join('::'),
            kind: 'element',
          },
        ],
      },
    ],
    partialFingerprints: {
      primaryLocationLineHash: hash,
    },
    properties,
  };
}

/**
 * Format a SpatialReport (audit/diff) or ReplayResult/JourneyResult as a SARIF 2.1.0 JSON string.
 */
export function formatSarif(report, options = {}) {
  const isMultiStep = Boolean(report && Array.isArray(report.steps));
  const rules = SPATIAL_SARIF_RULES.map((r) => ({ ...r }));
  const ruleIndexMap = new Map(rules.map((r, i) => [r.id, i]));
  const results = [];

  const defaultUri = isMultiStep
    ? report?.dir
      ? path.join(report.dir, 'journey.json')
      : 'journey.json'
    : 'spatial-check.json';
  const artifactUri = normalizeArtifactUri(options.artifactUri || defaultUri);

  if (isMultiStep) {
    for (const step of report.steps) {
      const stepName = step?.name || 'step';
      for (const f of step?.audit?.findings || []) {
        results.push(buildFindingResult(f, { isDiff: false, stepName, artifactUri, rules, ruleIndexMap }));
      }
      for (const f of step?.diff?.findings || []) {
        results.push(buildFindingResult(f, { isDiff: true, stepName, artifactUri, rules, ruleIndexMap }));
      }
      const stepIssues = [
        ...(step?.mismatches || []).map((message) => ({ kind: 'EXPECTED_FINDINGS_MISMATCH', message })),
        ...(step?.failures || []),
      ];
      for (const { kind: ruleId, message } of stepIssues) {
        const ruleIndex = ensureRule(rules, ruleIndexMap, ruleId);
        results.push({
          ruleId,
          ruleIndex,
          level: 'error',
          message: { text: `[${stepName}] ${message}` },
          locations: [
            {
              physicalLocation: {
                artifactLocation: { uri: artifactUri },
                region: { startLine: 1 },
              },
              logicalLocations: [
                {
                  name: stepName,
                  fullyQualifiedName: `${report.name || 'replay'}::${stepName}`,
                  kind: 'step',
                },
              ],
            },
          ],
          partialFingerprints: {
            primaryLocationLineHash: computeSarifFingerprint([ruleId, stepName, message]),
          },
          properties: { step: stepName },
        });
      }
    }
  } else {
    const isDiff = report?.mode === 'diff';
    for (const f of report?.findings || []) {
      results.push(buildFindingResult(f, { isDiff, stepName: null, artifactUri, rules, ruleIndexMap }));
    }
  }

  const sarif = {
    $schema: SARIF_SCHEMA_URI,
    version: SARIF_VERSION,
    runs: [
      {
        tool: {
          driver: {
            name: options.toolName || 'spatial-check',
            version: CORE_VERSION,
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
