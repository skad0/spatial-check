// SHA-256 content-addressed spatial recordings & offline deterministic replay.
// Includes strict path-traversal and symlink checks.

import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { audit, roundPx } from './audit.mjs';
import { diff } from './diff.mjs';

const SHA256_RE = /^[0-9a-f]{64}$/;

function assertSafePath(targetPath, baseDir = null) {
  const resolved = path.resolve(targetPath);
  if (baseDir !== null) {
    const resolvedBase = path.resolve(baseDir);
    if (resolved !== resolvedBase && !resolved.startsWith(resolvedBase + path.sep)) {
      throw new Error(`Path traversal rejected: ${targetPath}`);
    }
  }
  if (fs.existsSync(resolved)) {
    const st = fs.lstatSync(resolved);
    if (st.isSymbolicLink()) {
      throw new Error(`Symlink rejected in recording path: ${resolved}`);
    }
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

function sha256Hex(str) {
  return crypto.createHash('sha256').update(str, 'utf8').digest('hex');
}

function canonicalJson(value) {
  return JSON.stringify(value, null, 2) + '\n';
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
      ? [{ name: journey.name || 'default', snapshots: journey.snapshots }]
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
        fs.writeFileSync(blobPath, payload, 'utf8');
      }
      writtenHashes.add(hash);
      snapshotHashes.push(hash);
    }
    manifestSteps.push({
      name: step.name || `step-${manifestSteps.length + 1}`,
      snapshotHashes,
      ...(step.diffFromPrev ? { diffFromPrev: true } : {}),
    });
  }

  const manifest = {
    schemaVersion: 1,
    name: journey?.name || 'spatial-journey',
    createdAt: journey?.createdAt || new Date().toISOString(),
    ...(journey?.url ? { url: journey.url } : {}),
    ...(journey?.rules ? { rules: journey.rules } : {}),
    steps: manifestSteps,
  };

  const manifestPath = assertNoSymlinkChain(rootDir, ['journey.json']);
  fs.writeFileSync(manifestPath, canonicalJson(manifest), 'utf8');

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

  const mergedRules = { ...(manifest.rules || {}), ...(options || {}) };
  const steps = [];
  let prevSnapshots = null;
  let totalFindings = 0;
  let allOk = true;
  let verifiedBlobs = 0;

  for (const stepDef of manifest.steps) {
    const hashes = Array.isArray(stepDef.snapshotHashes) ? stepDef.snapshotHashes : [];
    const snapshots = [];

    for (const hash of hashes) {
      if (typeof hash !== 'string' || !SHA256_RE.test(hash)) {
        throw new Error(`Invalid SHA-256 blob hash rejected: ${String(hash)}`);
      }
      const blobPath = assertNoSymlinkChain(blobsDir, [`${hash}.json`]);
      if (!fs.existsSync(blobPath)) {
        throw new Error(`Missing recording blob: ${hash}.json`);
      }
      const raw = fs.readFileSync(blobPath, 'utf8');
      const actualHash = sha256Hex(raw);
      if (actualHash !== hash) {
        throw new Error(`SHA-256 mismatch for blob ${hash}: got ${actualHash}`);
      }
      verifiedBlobs++;
      snapshots.push(JSON.parse(raw));
    }

    const auditReport = audit(snapshots, mergedRules);
    const diffReport = stepDef.diffFromPrev && prevSnapshots ? diff(prevSnapshots, snapshots, mergedRules) : null;
    const stepOk = auditReport.ok && (!diffReport || diffReport.ok);
    if (!stepOk) allOk = false;
    totalFindings += auditReport.findings.length + (diffReport ? diffReport.findings.length : 0);

    steps.push({
      name: stepDef.name,
      ok: stepOk,
      snapshots,
      audit: auditReport,
      ...(diffReport ? { diff: diffReport } : {}),
    });
    prevSnapshots = snapshots;
  }

  return {
    ok: allOk,
    name: manifest.name || 'spatial-journey',
    dir: rootDir,
    verifiedBlobs,
    totalFindings,
    durationMs: roundPx(performance.now() - t0),
    steps,
  };
}

export const record = saveRecording;
export const replay = replayRecording;
