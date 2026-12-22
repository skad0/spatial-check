// SHA-256 content-addressed spatial recordings & offline deterministic replay.
// Includes strict path-traversal, symlink guards, and atomic temp+fsync+rename writes.
// Canonical v1 manifest & blobs/<sha256>.json format shared with crates/spatial-check.

import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { audit, roundPx } from './audit.mjs';
import { DIFF_KINDS, diff } from './diff.mjs';

const SHA256_RE = /^[0-9a-f]{64}$/;
let tmpSeq = 0;

function assertSafePath(targetPath, baseDir = null) {
  const resolved = path.resolve(targetPath);
  if (baseDir !== null) {
    const resolvedBase = path.resolve(baseDir);
    if (resolved !== resolvedBase && !resolved.startsWith(resolvedBase + path.sep)) {
      throw new Error(`Path traversal rejected: ${targetPath}`);
    }
  }
  try {
    const st = fs.lstatSync(resolved);
    if (st.isSymbolicLink()) {
      throw new Error(`Symlink rejected in recording path: ${resolved}`);
    }
  } catch (err) {
    if (err && err.code !== 'ENOENT') throw err;
  }
  return resolved;
}

function assertNoSymlinkChain(rootDir, relativeSegments) {
  let cur = path.resolve(rootDir);
  assertSafePath(cur);
  for (const seg of relativeSegments) {
    if (!seg || seg === '.' || seg === '..' || seg.includes('/') || seg.includes('\\') || seg.includes('\0')) {
      throw new Error(`Invalid path segment rejected: ${seg}`);
    }
    cur = path.join(cur, seg);
    assertSafePath(cur, rootDir);
  }
  return cur;
}

function atomicWriteNoSymlink(targetPath, baseDir, content) {
  const safeTarget = assertSafePath(targetPath, baseDir);
  const parentDir = path.dirname(safeTarget);
  assertSafePath(parentDir, baseDir);

  const tmpName = `.spatial-tmp-${process.pid}-${tmpSeq++}-${path.basename(safeTarget)}`;
  const tmpPath = path.join(parentDir, tmpName);
  let fd = null;
  try {
    fd = fs.openSync(tmpPath, 'wx', 0o644);
    fs.writeFileSync(fd, content, 'utf8');
    fs.fsyncSync(fd);
    fs.closeSync(fd);
    fd = null;
    // Re-check target right before rename to close symlink swap window
    assertSafePath(safeTarget, baseDir);
    fs.renameSync(tmpPath, safeTarget);
  } catch (err) {
    if (fd !== null) {
      try {
        fs.closeSync(fd);
      } catch {
        // ignore
      }
    }
    try {
      fs.unlinkSync(tmpPath);
    } catch {
      // ignore
    }
    throw err;
  }
}

function sha256Hex(str) {
  return crypto.createHash('sha256').update(str, 'utf8').digest('hex');
}

function canonicalJson(value) {
  return JSON.stringify(value, null, 2) + '\n';
}

/** JSON-safe audit/diff options: a RegExp would otherwise serialize as `{}` and match nothing on replay. */
function serializeRules(rules) {
  if (!rules?.forbiddenText) return rules;
  const list = Array.isArray(rules.forbiddenText) ? rules.forbiddenText : [rules.forbiddenText];
  return {
    ...rules,
    forbiddenText: list.map((p) => (p instanceof RegExp ? { pattern: p.source, flags: p.flags.replace(/[gy]/g, '') } : p)),
  };
}

/** Only `kinds`, each with the severity that `rules` gives it. */
function selectKinds(kinds, rules) {
  const severityFor = (kind) => (typeof rules?.[kind] === 'string' ? rules[kind] : true);
  return Object.fromEntries(DIFF_KINDS.map((kind) => [kind, kinds.includes(kind) && severityFor(kind)]));
}

function findingSignature(f) {
  return `${f.viewportId || ''}|${f.kind}|${f.severity || 'error'}|${f.nodeId || ''}|${f.secondaryNodeId || ''}`;
}

function compareExpectedFindings(expected, found) {
  // Rust writes an empty list when nothing is expected. That means no errors; warnings may appear.
  const actual = expected.length > 0 ? found : found.filter((f) => f.severity !== 'warning');
  const expCounts = new Map();
  for (const f of expected) {
    const sig = findingSignature(f);
    expCounts.set(sig, (expCounts.get(sig) || 0) + 1);
  }
  const actCounts = new Map();
  for (const f of actual) {
    const sig = findingSignature(f);
    actCounts.set(sig, (actCounts.get(sig) || 0) + 1);
  }
  const mismatches = [];
  for (const [sig, expN] of expCounts) {
    const actN = actCounts.get(sig) || 0;
    if (actN < expN) mismatches.push(`missing expected finding (${expN - actN}x): ${sig}`);
  }
  for (const [sig, actN] of actCounts) {
    const expN = expCounts.get(sig) || 0;
    if (actN > expN) mismatches.push(`unexpected finding (${actN - expN}x): ${sig}`);
  }
  return mismatches;
}

export function saveRecording(dir, journey) {
  if (!dir || typeof dir !== 'string') {
    throw new Error('saveRecording requires a target directory path');
  }
  const rootDir = assertSafePath(dir);
  fs.mkdirSync(rootDir, { recursive: true });
  assertSafePath(rootDir);

  const blobsDir = assertNoSymlinkChain(rootDir, ['blobs']);
  fs.mkdirSync(blobsDir, { recursive: true });
  assertSafePath(blobsDir, rootDir);

  const rawSteps = Array.isArray(journey?.steps)
    ? journey.steps
    : Array.isArray(journey?.snapshots)
      ? [{ name: journey.name || journey.id || 'default', snapshots: journey.snapshots }]
      : Array.isArray(journey)
        ? [{ name: 'default', snapshots: journey }]
        : [];

  const manifestSteps = [];
  const writtenHashes = new Set();

  for (const step of rawSteps) {
    const snapshots = Array.isArray(step.snapshots) ? step.snapshots : [];
    const snapshotHashes = [];
    for (const snap of snapshots) {
      const payload = canonicalJson(snap);
      const hash = sha256Hex(payload);
      const blobPath = assertNoSymlinkChain(blobsDir, [`${hash}.json`]);
      if (!fs.existsSync(blobPath)) {
        atomicWriteNoSymlink(blobPath, blobsDir, payload);
      }
      writtenHashes.add(hash);
      snapshotHashes.push(hash);
    }
    manifestSteps.push({
      name: step.name || `step-${manifestSteps.length + 1}`,
      snapshotHashes,
      ...(step.diffFromPrev ? { diffFromPrev: true } : {}),
      ...(step.rules ? { rules: serializeRules(step.rules) } : {}),
      ...(Array.isArray(step.diffRules) ? { diffRules: step.diffRules } : {}),
      ...(step.failures?.length ? { failures: step.failures.map(({ kind, message }) => ({ kind, message })) } : {}),
      ...(Array.isArray(step.expectedFindings) ? { expectedFindings: step.expectedFindings } : {}),
    });
  }

  const rules = journey?.rules || journey?.auditOptions || null;
  const manifest = {
    schemaVersion: 1,
    name: journey?.name || journey?.id || 'spatial-journey',
    createdAt: journey?.createdAt || new Date().toISOString(),
    ...(journey?.url ? { url: journey.url } : {}),
    ...(journey?.description ? { description: journey.description } : {}),
    ...(rules ? { rules: serializeRules(rules) } : {}),
    steps: manifestSteps,
  };

  const manifestPath = assertNoSymlinkChain(rootDir, ['journey.json']);
  atomicWriteNoSymlink(manifestPath, rootDir, canonicalJson(manifest));

  return {
    dir: rootDir,
    manifestPath,
    blobCount: writtenHashes.size,
    stepCount: manifestSteps.length,
    manifest,
  };
}

export function replayRecording(dir, options = {}) {
  const t0 = performance.now();
  if (!dir || typeof dir !== 'string') {
    throw new Error('replayRecording requires a recording directory path');
  }
  const rootDir = assertSafePath(dir);
  const manifestPath = assertNoSymlinkChain(rootDir, ['journey.json']);
  const blobsDir = assertNoSymlinkChain(rootDir, ['blobs']);

  if (!fs.existsSync(manifestPath)) {
    throw new Error(`Recording manifest not found: ${manifestPath}`);
  }

  const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
  if (!manifest || !Array.isArray(manifest.steps)) {
    throw new Error(`Invalid journey.json manifest in ${rootDir}`);
  }

  const manifestRules = manifest.rules || manifest.auditOptions || {};
  const steps = [];
  let prevSnapshots = null;
  let totalFindings = 0;
  let totalFailures = 0;
  let allOk = true;
  let verifiedBlobs = 0;

  for (const stepDef of manifest.steps) {
    // Support both canonical `snapshotHashes` and legacy Rust `snapshotBlobs`
    const hashes = Array.isArray(stepDef.snapshotHashes)
      ? stepDef.snapshotHashes
      : Array.isArray(stepDef.snapshotBlobs)
        ? stepDef.snapshotBlobs
        : [];
    const snapshots = [];

    for (const hash of hashes) {
      if (typeof hash !== 'string' || !SHA256_RE.test(hash)) {
        throw new Error(`Invalid SHA-256 blob hash rejected: ${String(hash)}`);
      }
      // Prefer canonical `blobs/<sha256>.json`, fallback to legacy Rust `blobs/<sha256>`
      let blobPath = assertNoSymlinkChain(blobsDir, [`${hash}.json`]);
      if (!fs.existsSync(blobPath)) {
        const legacyPath = assertNoSymlinkChain(blobsDir, [hash]);
        if (fs.existsSync(legacyPath)) {
          blobPath = legacyPath;
        } else {
          throw new Error(`Missing recording blob: ${hash}.json`);
        }
      }
      const raw = fs.readFileSync(blobPath, 'utf8');
      const actualHash = sha256Hex(raw);
      if (actualHash !== hash) {
        throw new Error(`SHA-256 mismatch for blob ${hash}: got ${actualHash}`);
      }
      verifiedBlobs++;
      snapshots.push(JSON.parse(raw));
    }

    // A step's own `rules` replace the manifest's, and `diffRules` select the diff kinds.
    const stepRules = { ...(stepDef.rules || manifestRules), ...(options || {}) };
    const auditReport = audit(snapshots, stepRules);
    const diffRules = Array.isArray(stepDef.diffRules) ? { ...stepRules, rules: selectKinds(stepDef.diffRules, stepRules.rules) } : stepRules;
    const diffReport = stepDef.diffFromPrev && prevSnapshots ? diff(prevSnapshots, snapshots, diffRules) : null;
    // Failures seen live that geometry alone cannot re-check (semantic assertions, actions).
    const failures = Array.isArray(stepDef.failures) ? stepDef.failures : [];
    const hasExpected = Array.isArray(stepDef.expectedFindings);
    const mismatches = hasExpected ? compareExpectedFindings(stepDef.expectedFindings, auditReport.findings) : [];
    const auditOk = hasExpected ? mismatches.length === 0 : auditReport.ok;
    const stepOk = auditOk && (!diffReport || diffReport.ok) && failures.length === 0;
    totalFailures += failures.length;
    if (!stepOk) allOk = false;
    totalFindings += auditReport.findings.length + (diffReport ? diffReport.findings.length : 0);

    steps.push({
      name: stepDef.name,
      ok: stepOk,
      snapshots,
      audit: auditReport,
      ...(diffReport ? { diff: diffReport } : {}),
      ...(hasExpected ? { mismatches } : {}),
      ...(failures.length > 0 ? { failures } : {}),
    });
    prevSnapshots = snapshots;
  }

  return {
    ok: allOk,
    name: manifest.name || manifest.id || 'spatial-journey',
    dir: rootDir,
    verifiedBlobs,
    totalFindings,
    totalFailures,
    durationMs: roundPx(performance.now() - t0),
    steps,
  };
}

export const record = saveRecording;
export const replay = replayRecording;
