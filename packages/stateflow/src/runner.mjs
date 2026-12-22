// Dual fast oracle runner for Stateflow (.ui) specs across any AppDriver.
// Runs Geometry invariants (spatial-check) + Semantic assertions + Transition diff
// + failure/opt-in screenshots + SHA-256 recordings + fuzz trace shrinking.

import fs from 'node:fs';
import path from 'node:path';
import { audit, diff, saveRecording } from '@spatial-check/core';
import { filterDiffRulesByCapabilities, filterRulesByCapabilities, resolveVerbForDriver, validateDriverCapabilities } from './driver.mjs';
import { parseStateflow } from './parser.mjs';
import { planExecution, shrinkTrace } from './planner.mjs';
import { evaluateSemanticAssertions } from './semantics.mjs';

function roundMs(n) {
  return Math.round(n * 100) / 100;
}

function compileForbiddenList(list) {
  return (list || []).map((entry) => {
    if (typeof entry === 'string' || entry instanceof RegExp) return entry;
    if (entry.pattern) return new RegExp(entry.pattern, entry.flags || '');
    // Literals are matched as text: `forbid "$5 (off)"` must not be read as a regex.
    return entry.literal ? new RegExp(entry.literal.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')) : '';
  }).filter(Boolean);
}

function buildAuditOptionsForState(ir, stateDef, capabilities) {
  const baseRules = stateDef.invariants?.layoutRules || ir.always?.layoutRules || [];
  const minTargetPx = stateDef.invariants?.minTargetPx ?? ir.always?.minTargetPx ?? null;
  const forbiddenRaw = [...(ir.always?.forbiddenText || []), ...(stateDef.invariants?.forbiddenText || [])];
  const requested = [...baseRules];
  if (minTargetPx !== null && !requested.includes('TARGET_TOO_SMALL')) requested.push('TARGET_TOO_SMALL');
  if (forbiddenRaw.length > 0 && !requested.includes('FORBIDDEN_TEXT')) requested.push('FORBIDDEN_TEXT');

  const { activeRules, skippedRules } = filterRulesByCapabilities(requested, capabilities);
  return {
    auditOpts: {
      rules: activeRules,
      ...(minTargetPx !== null ? { minTargetPx } : {}),
      ...(forbiddenRaw.length > 0 ? { forbiddenText: compileForbiddenList(forbiddenRaw) } : {}),
    },
    skippedRules,
  };
}

function resolveUrl(baseUrl, url) {
  if (!url) return baseUrl || undefined;
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(url)) return url;
  if (!baseUrl) return url;
  return baseUrl.replace(/\/+$/, '') + '/' + url.replace(/^\/+/, '');
}

async function executeActionStep(step, ir, driver, capabilities, hooks, context) {
  if (step.kind === 'use') {
    const setupSteps = ir.setups?.[step.setup];
    if (!setupSteps) throw new Error(`Undefined setup "${step.setup}"`);
    for (const sub of setupSteps) {
      await executeActionStep(sub, ir, driver, capabilities, hooks, context);
    }
    return;
  }

  if (step.kind === 'hook') {
    const fn = hooks && hooks[step.hook];
    if (typeof fn !== 'function') {
      throw new Error(`Missing companion hook "${step.hook}()" — pass it via options.hooks`);
    }
    await fn(step.args || {}, { driver, ir, ...context });
    return;
  }

  const resolvedVerb = resolveVerbForDriver(step.verbs, capabilities);
  const normalized = {
    ...step,
    verb: resolvedVerb,
    ...(step.url ? { url: resolveUrl(ir.baseUrl, step.url) } : {}),
  };
  await driver.perform(normalized, hooks);
}

async function executeSingleRun(run, ir, driver, capabilities, options, screenshotCounter) {
  const t0 = performance.now();
  const hooks = options.hooks || {};
  const screenshotDir = options.screenshotDir || null;
  const alwaysScreenshots = Boolean(options.screenshots);
  const disableScreenshots = Boolean(options._disableScreenshots);
  const captureRecording = Boolean(options.recordDir);
  const needsDiffSnapshots = Object.values(ir.states || {}).some(
    (s) => Array.isArray(s.diffRules) && s.diffRules.length > 0,
  );
  const viewports = capabilities.supportsViewportResize ? (options.viewports || ir.viewports || [1280, 390]) : undefined;
  const entryState = ir.states[run.entryState];
  if (!entryState) throw new Error(`Unknown entry state "${run.entryState}"`);

  // Find initial open url if present in entry steps
  const firstOpen = (entryState.entry || []).find((s) => s.kind === 'action' && s.verbs?.includes('open'));
  await driver.reset(firstOpen ? resolveUrl(ir.baseUrl, firstOpen.url) : ir.baseUrl || undefined);

  // Run entry steps (including setups/hooks; driver.reset handles base URL if needed, open steps still execute cleanly)
  for (const step of entryState.entry || []) {
    await executeActionStep(step, ir, driver, capabilities, hooks, { run: run.name, state: entryState.name });
  }

  const stepResults = [];
  const recordingSteps = [];
  let prevSnapshots = null;
  let runOk = true;
  const allSkippedRules = new Map();

  async function verifyCurrentState(stateDef, viaTransition) {
    const semNodes = await driver.observeSemantics();
    const semanticResult = evaluateSemanticAssertions(stateDef.assertions, semNodes);
    const snapshots = await driver.observeGeometry(viewports);
    const { auditOpts, skippedRules: skippedAuditRules } = buildAuditOptionsForState(ir, stateDef, capabilities);
    const keep = filterDiffRulesByCapabilities(stateDef.diffRules, capabilities);
    const skippedRules = [...skippedAuditRules, ...keep.skippedRules];
    for (const sk of skippedRules) allSkippedRules.set(sk.rule, sk.reason);

    const auditReport = audit(snapshots, auditOpts);
    const diffReport =
      viaTransition && prevSnapshots && keep.activeRules.length > 0
        ? diff(prevSnapshots, snapshots, { rules: keep.activeRules })
        : null;

    const ok = semanticResult.ok && auditReport.ok && (!diffReport || diffReport.ok);
    if (!ok) runOk = false;

    let screenshotPath = null;
    const shouldScreenshot = !disableScreenshots && (!ok || Boolean(stateDef.captureScreenshot) || alwaysScreenshots);
    if (shouldScreenshot) {
      screenshotCounter.count++;
      const slug = `${run.name}-${screenshotCounter.count}-${stateDef.name}`.replace(/[^a-zA-Z0-9_-]+/g, '_');
      const targetPath = screenshotDir ? path.join(screenshotDir, `${slug}.png`) : `${slug}.png`;
      if (screenshotDir) fs.mkdirSync(screenshotDir, { recursive: true });
      screenshotPath = await driver.screenshot(targetPath);
    }

    const stepRecord = {
      state: stateDef.name,
      via: viaTransition ? viaTransition.variant : 'entry',
      ok,
      semantics: semanticResult,
      audit: auditReport,
      ...(diffReport ? { diff: diffReport } : {}),
      skippedRules,
      ...(screenshotPath ? { screenshotPath } : {}),
    };
    stepResults.push(stepRecord);
    if (captureRecording) {
      recordingSteps.push({
        name: `${run.name}:${stateDef.name}`,
        snapshots,
        rules: auditOpts,
        ...(diffReport ? { diffFromPrev: true, diffRules: keep.activeRules } : {}),
        failures: semanticResult.failures,
      });
    }
    prevSnapshots = needsDiffSnapshots ? snapshots : null;
    return ok;
  }

  await verifyCurrentState(entryState, null);

  for (const tr of run.transitions || []) {
    if (!runOk && options.stopOnFirstFailure) break;
    for (const step of tr.steps) {
      await executeActionStep(step, ir, driver, capabilities, hooks, {
        run: run.name,
        from: tr.from,
        to: tr.to,
        transition: tr.id,
      });
    }
    const targetState = ir.states[tr.to];
    await verifyCurrentState(targetState, tr);
  }

  return {
    name: run.name,
    entryState: run.entryState,
    ok: runOk,
    steps: stepResults,
    recordingSteps,
    skippedRules: [...allSkippedRules.entries()].map(([rule, reason]) => ({ rule, reason })),
    durationMs: roundMs(performance.now() - t0),
  };
}

export async function runStateflow(irOrSource, driver, options = {}) {
  const t0 = performance.now();
  const ir = typeof irOrSource === 'string' ? parseStateflow(irOrSource, options) : irOrSource;
  if (ir.validation && !ir.validation.valid) {
    throw new Error(`Invalid Stateflow spec "${ir.app}": ${ir.validation.errors.join('; ')}`);
  }

  const capabilities = validateDriverCapabilities(driver);
  const plan = planExecution(ir, options);
  const screenshotCounter = { count: 0 };

  const runResults = [];
  const allRecordingSteps = [];
  let shrunkRepro = null;

  try {
    await driver.start();
    for (const run of plan.runs) {
      const res = await executeSingleRun(run, ir, driver, capabilities, options, screenshotCounter);
      runResults.push(res);
      if (options.recordDir && res.recordingSteps.length > 0) {
        allRecordingSteps.push(...res.recordingSteps);
      }

      // Automatic trace shrinking on fuzz failure
      if (!res.ok && plan.strategy === 'fuzz' && options.shrink !== false && !shrunkRepro) {
        shrunkRepro = await shrinkTrace(run, async (candidate) => {
          const check = await executeSingleRun(
            candidate,
            ir,
            driver,
            capabilities,
            {
              ...options,
              recordDir: undefined,
              screenshots: false,
              _disableScreenshots: true,
              stopOnFirstFailure: true,
            },
            screenshotCounter,
          );
          return !check.ok;
        });
      }
    }
  } finally {
    await driver.stop();
  }

  let recording = null;
  if (options.recordDir) {
    recording = saveRecording(options.recordDir, {
      name: ir.app,
      url: ir.baseUrl || undefined,
      steps: allRecordingSteps,
    });
  }

  const ok = runResults.every((r) => r.ok);
  const totalGeometryFindings = runResults.reduce(
    (sum, r) => sum + r.steps.reduce((s, st) => s + st.audit.findings.length + (st.diff ? st.diff.findings.length : 0), 0),
    0,
  );
  const totalSemanticFailures = runResults.reduce(
    (sum, r) => sum + r.steps.reduce((s, st) => s + st.semantics.failures.length, 0),
    0,
  );

  return {
    ok,
    app: ir.app,
    strategy: plan.strategy,
    platform: capabilities.platform,
    geometryTier: capabilities.geometryTier,
    stats: plan.stats,
    totalGeometryFindings,
    totalSemanticFailures,
    screenshotsCaptured: screenshotCounter.count,
    durationMs: roundMs(performance.now() - t0),
    runs: runResults.map(({ recordingSteps: _drop, ...rest }) => rest),
    ...(shrunkRepro ? { shrunkRepro } : {}),
    ...(recording ? { recording: { dir: recording.dir, blobCount: recording.blobCount, stepCount: recording.stepCount } } : {}),
  };
}

export function formatStateflowReport(result) {
  const status = result.ok ? 'PASS' : 'FAIL';
  const lines = [
    `stateflow [${result.app}] ${status} — strategy=${result.strategy} platform=${result.platform} (${result.geometryTier})`,
    `  coverage: ${result.stats.coveredStates}/${result.stats.reachableStates} states, ${result.stats.coveredTransitions}/${result.stats.reachableTransitions} transitions, ${result.stats.resetCount} reset(s), ${result.durationMs}ms`,
    `  findings: ${result.totalGeometryFindings} geometry, ${result.totalSemanticFailures} semantic, ${result.screenshotsCaptured} screenshot(s)`,
  ];

  for (const run of result.runs) {
    if (run.skippedRules && run.skippedRules.length > 0) {
      lines.push(`  skipped (${run.name}): ${run.skippedRules.map((s) => s.rule).join(', ')}`);
    }
    for (const st of run.steps) {
      if (st.ok) continue;
      lines.push(`  FAIL [${run.name}] -> ${st.state} (via: ${st.via})`);
      for (const sf of st.semantics.failures) {
        lines.push(`    - [SEMANTIC] ${sf.message}`);
      }
      for (const gf of st.audit.findings) {
        lines.push(`    - [${gf.kind}@${gf.viewportId}] ${gf.message}`);
      }
      if (st.diff) {
        for (const df of st.diff.findings) {
          lines.push(`    - [DIFF:${df.kind}@${df.viewportId}] ${df.message}`);
        }
      }
      if (st.screenshotPath) {
        lines.push(`    - screenshot: ${st.screenshotPath}`);
      }
    }
  }

  if (result.shrunkRepro) {
    const seq = [result.shrunkRepro.run.entryState, ...result.shrunkRepro.run.transitions.map((t) => t.to)].join(' -> ');
    lines.push(
      `  minimal repro (shrunk ${result.shrunkRepro.originalLength} -> ${result.shrunkRepro.shrunkLength} steps): ${seq}`,
    );
  }
  return lines.join('\n');
}

export function formatStateflowCompact(result, maxFailures = 8) {
  const dedup = new Map();
  let total = 0;
  const addFailure = (entry) => {
    total++;
    const key = `${entry.state}|${entry.k}|${entry.vp || ''}|${entry.id || ''}|${entry.msg || ''}`;
    if (!dedup.has(key)) {
      dedup.set(key, entry);
    }
  };
  for (const run of result.runs) {
    for (const st of run.steps) {
      if (st.ok) continue;
      for (const sf of st.semantics.failures) {
        addFailure({ state: st.state, via: st.via, k: sf.kind, msg: sf.message });
      }
      for (const gf of st.audit.findings) {
        addFailure({ state: st.state, via: st.via, k: gf.kind, vp: gf.viewportId, id: gf.nodeId, m: gf.metrics });
      }
      if (st.diff) {
        for (const df of st.diff.findings) {
          addFailure({ state: st.state, via: st.via, k: `DIFF:${df.kind}`, vp: df.viewportId, id: df.nodeId, m: df.metrics });
        }
      }
    }
  }
  const uniqueFailures = [...dedup.values()];
  const clipped = uniqueFailures.slice(0, maxFailures);
  return JSON.stringify({
    ok: result.ok,
    app: result.app,
    strategy: result.strategy,
    platform: result.platform,
    tier: result.geometryTier,
    ms: result.durationMs,
    cov: { s: `${result.stats.coveredStates}/${result.stats.reachableStates}`, t: `${result.stats.coveredTransitions}/${result.stats.reachableTransitions}` },
    total,
    unique: uniqueFailures.length,
    ...(uniqueFailures.length > clipped.length ? { truncated: uniqueFailures.length - clipped.length } : {}),
    failures: clipped,
    ...(result.shrunkRepro
      ? {
          repro: [
            result.shrunkRepro.run.entryState,
            ...result.shrunkRepro.run.transitions.map((t) => `${t.variant} => ${t.to}`),
          ],
        }
      : {}),
  });
}
