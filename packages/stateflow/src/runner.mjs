// Dual fast oracle runner for Stateflow (.ui) specs across any AppDriver.
// Runs Geometry invariants (spatial-check) + Semantic assertions + Transition diff
// + failure/opt-in screenshots + SHA-256 recordings + fuzz trace shrinking.

import fs from 'node:fs';
import path from 'node:path';
import { audit, diff, saveRecording } from '@spatial-check/core';
import { filterDiffRulesByCapabilities, filterRulesByCapabilities, resolveVerbForDriver, validateDriverCapabilities } from './driver.mjs';
import { describeError, stepFailures } from './failures.mjs';
import { formatStepLabel, parseStateflow } from './parser.mjs';
import { measureCoverage, planExecution, planSmart, shrinkTrace } from './planner.mjs';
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
  if (/^(?:[a-z][a-z0-9+.-]*:\/\/|(?:about|blob|data|mailto|tel):)/i.test(url)) return url;
  if (!baseUrl) return url;
  // A deep-link prefix such as `shop://` has no host to put a slash after.
  if (baseUrl.endsWith('://')) return baseUrl + url.replace(/^\/+/, '');
  return baseUrl.replace(/\/+$/, '') + '/' + url.replace(/^\/+/, '');
}

const DEFAULT_ASSERT_TIMEOUT_MS = 3000;
const ASSERT_POLL_MS = 100;

/** Re-check `see` / `not see` until they hold or time runs out, since UIs update asynchronously. */
async function awaitAssertions(driver, assertions, timeoutMs) {
  const deadline = performance.now() + timeoutMs;
  for (;;) {
    const result = evaluateSemanticAssertions(assertions, await observe(() => driver.observeSemantics(), deadline));
    if (result.ok || performance.now() >= deadline) return result;
    await new Promise((resolve) => setTimeout(resolve, ASSERT_POLL_MS));
  }
}

/** Looking at the app fails while it navigates or animates, so try until `deadline`. */
async function observe(look, deadline) {
  for (;;) {
    try {
      return await look();
    } catch (err) {
      if (performance.now() >= deadline) throw err;
      await new Promise((resolve) => setTimeout(resolve, ASSERT_POLL_MS));
    }
  }
}

/** A missing hook is a setup mistake, not an app failure, so it is reported before anything runs. */
function assertHooksExist(ir, hooks) {
  const sequences = [
    ...Object.values(ir.setups || {}),
    ...Object.values(ir.states || {}).map((s) => s.entry || []),
    ...(ir.transitions || []).map((t) => t.steps),
  ];
  for (const step of sequences.flat()) {
    if (step.kind === 'hook' && typeof hooks?.[step.hook] !== 'function') {
      throw new Error(`Missing companion hook "${step.hook}()" — pass it via options.hooks (CLI: --hooks <file.mjs>)`);
    }
  }
}

/** Run steps in order; the first failure is returned as an ACTION_FAILED record instead of thrown. */
async function attemptSteps(steps, line, runStep) {
  for (const step of steps) {
    try {
      await runStep(step);
    } catch (err) {
      const action = step.label || formatStepLabel(step);
      return { kind: 'ACTION_FAILED', message: `${action} failed: ${describeError(err)}`, action, ...(line ? { line } : {}) };
    }
  }
  return null;
}

/** Inline `use Setup` references (cycles are rejected by validation). */
function expandSetups(steps, ir) {
  return (steps || []).flatMap((step) => (step.kind === 'use' ? expandSetups(ir.setups[step.setup], ir) : [step]));
}

async function executeActionStep(step, ir, driver, capabilities, hooks, context) {
  if (step.kind === 'hook') {
    await hooks[step.hook](step.args || {}, { driver, ir, ...context });
    return;
  }

  const resolvedVerb = resolveVerbForDriver(step.verbs, capabilities);
  // Touch platforms have no hover; the state it leads to is still verified.
  if (resolvedVerb === 'hover' && !capabilities.supportsHover) return;
  const normalized = {
    ...step,
    verb: resolvedVerb,
    ...(step.url ? { url: resolveUrl(ir.baseUrl, step.url) } : {}),
  };
  await driver.perform(normalized, hooks);
}

/** `viewport` is the width this run is confined to, or null when the driver has a single fixed size. */
async function executeSingleRun(run, ir, driver, capabilities, options, screenshotCounter, viewport) {
  const t0 = performance.now();
  const hooks = options.hooks || {};
  const screenshotDir = options.screenshotDir || null;
  const alwaysScreenshots = Boolean(options.screenshots);
  const disableScreenshots = Boolean(options._disableScreenshots);
  const captureRecording = Boolean(options.recordDir);
  const needsDiffSnapshots = Object.values(ir.states || {}).some(
    (s) => Array.isArray(s.diffRules) && s.diffRules.length > 0,
  );
  const entryState = ir.states[run.entryState];
  if (!entryState) throw new Error(`Unknown entry state "${run.entryState}"`);

  // Find initial open url if present in entry steps
  const entrySteps = expandSetups(entryState.entry, ir);
  const firstOpen = entrySteps.find((s) => s.kind === 'action' && s.verbs?.includes('open'));
  const resetUrl = firstOpen ? resolveUrl(ir.baseUrl, firstOpen.url) : ir.baseUrl || undefined;

  const stepResults = [];
  const recordingSteps = [];
  let prevSnapshots = null;
  let runOk = true;
  let actionError = null;
  const completed = [];
  const allSkippedRules = new Map();

  async function takeScreenshot(stateName) {
    if (disableScreenshots) return null;
    screenshotCounter.count++;
    const slug = `${run.name}-${screenshotCounter.count}-${stateName}`.replace(/[^a-zA-Z0-9_-]+/g, '_');
    const targetPath = screenshotDir ? path.join(screenshotDir, `${slug}.png`) : `${slug}.png`;
    if (screenshotDir) fs.mkdirSync(screenshotDir, { recursive: true });
    return driver.screenshot(targetPath);
  }

  /** Record that `stateName` was never reached. Later steps of this run depend on it, so the run ends. */
  async function recordActionFailure(error, stateName, via) {
    runOk = false;
    actionError = error;
    // The page may be gone after a failed action; the failure itself is what matters.
    const screenshotPath = await takeScreenshot(stateName).catch(() => null);
    stepResults.push({
      state: stateName,
      via,
      ok: false,
      actionError: error,
      semantics: { ok: true, checkedCount: 0, failures: [] },
      audit: { ok: true, mode: 'audit', durationMs: 0, viewportsChecked: [], findings: [] },
      skippedRules: [],
      ...(screenshotPath ? { screenshotPath } : {}),
    });
    if (captureRecording) recordingSteps.push({ name: `${run.name}:${stateName}`, snapshots: [], failures: [error] });
  }

  /** Returns an error record when the app could not be looked at. That is a failed step, not a crash. */
  async function verifyCurrentState(stateDef, viaTransition) {
    const timeoutMs = options.assertTimeoutMs ?? DEFAULT_ASSERT_TIMEOUT_MS;
    let semanticResult;
    let snapshots;
    try {
      semanticResult = await awaitAssertions(driver, stateDef.assertions, timeoutMs);
      snapshots = await observe(
        () => driver.observeGeometry(viewport === null ? undefined : [].concat(viewport)),
        performance.now() + timeoutMs,
      );
    } catch (err) {
      const action = `check ${stateDef.name}`;
      const error = { kind: 'ACTION_FAILED', message: `${action} failed: ${describeError(err)}`, action, ...(stateDef.line ? { line: stateDef.line } : {}) };
      await recordActionFailure(error, stateDef.name, viaTransition ? viaTransition.variant : 'entry');
      return error;
    }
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

    const wantsScreenshot = !ok || Boolean(stateDef.captureScreenshot) || alwaysScreenshots;
    const screenshotPath = wantsScreenshot ? await takeScreenshot(stateDef.name).catch(() => null) : null;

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
    return null;
  }

  const resetStep = { label: `open ${resetUrl || 'app'}`, run: () => driver.reset(resetUrl) };
  if (typeof viewport === 'number') await driver.setViewport(viewport);
  // `reset` already opened the page, so an `open` that comes first would only load it again. One that
  // follows a hook still runs: the hook may have seeded data the page reads on load.
  const remainingEntrySteps = entrySteps[0] === firstOpen ? entrySteps.slice(1) : entrySteps;
  let entryError = await attemptSteps([resetStep, ...remainingEntrySteps], entryState.line, (step) =>
    step === resetStep
      ? step.run()
      : executeActionStep(step, ir, driver, capabilities, hooks, { run: run.name, state: entryState.name }),
  );
  if (entryError) await recordActionFailure(entryError, entryState.name, 'entry');
  else entryError = await verifyCurrentState(entryState, null);

  for (const tr of entryError ? [] : run.transitions || []) {
    if (!runOk && options.stopOnFirstFailure) break;
    const error = await attemptSteps(expandSetups(tr.steps, ir), tr.line, (step) =>
      executeActionStep(step, ir, driver, capabilities, hooks, {
        run: run.name,
        from: tr.from,
        to: tr.to,
        transition: tr.id,
      }),
    );
    if (error) {
      await recordActionFailure(error, tr.to, tr.variant);
      break;
    }
    if (await verifyCurrentState(ir.states[tr.to], tr)) break;
    completed.push(tr);
  }

  return {
    name: run.name,
    ...(typeof viewport === 'number' ? { viewport } : {}),
    entryState: run.entryState,
    ok: runOk,
    steps: stepResults,
    recordingSteps,
    skippedRules: [...allSkippedRules.entries()].map(([rule, reason]) => ({ rule, reason })),
    durationMs: roundMs(performance.now() - t0),
    entered: !entryError,
    completed,
    failedTransition: actionError && !entryError ? run.transitions[completed.length] : null,
  };
}

/** Plan the transitions a failed action left untested, without going through that action again. */
function replanAfterFailure(ir, results) {
  return planSmart(ir, {
    resume: {
      avoid: new Set(results.map((r) => r.failedTransition?.id).filter(Boolean)),
      covered: new Set(results.flatMap((r) => r.completed.map((t) => t.id))),
      entered: new Set(results.map((r) => r.entryState)),
      brokenEntries: new Set(results.filter((r) => !r.entered).map((r) => r.entryState)),
      runCount: results.length,
    },
  }).runs;
}

/**
 * Viewports to run the plan at, one full pass each. Resizing a page in the middle of a flow closes
 * menus and leaves viewport-specific controls untested, so each pass keeps its size from start to end.
 * A driver without `setViewport` gets a single pass and resizes inside `observeGeometry`.
 */
function planPasses(ir, driver, capabilities, options) {
  if (!capabilities.supportsViewportResize) return [null];
  const widths = [options.viewports, ir.viewports].find((list) => list?.length > 0) || [1280, 390];
  return typeof driver.setViewport === 'function' ? widths : [widths];
}

export async function runStateflow(irOrSource, driver, options = {}) {
  const t0 = performance.now();
  const ir = typeof irOrSource === 'string' ? parseStateflow(irOrSource, options) : irOrSource;
  if (ir.validation && !ir.validation.valid) {
    throw new Error(`Invalid Stateflow spec "${ir.app}": ${ir.validation.errors.join('; ')}`);
  }

  assertHooksExist(ir, options.hooks);
  const capabilities = validateDriverCapabilities(driver);
  const plan = planExecution(ir, options);
  const screenshotCounter = { count: 0 };

  const passes = [];
  const allRecordingSteps = [];
  let shrunkRepro = null;

  try {
    await driver.start();
    const viewports = planPasses(ir, driver, capabilities, options);
    for (const viewport of viewports) {
      const results = [];
      passes.push(results);
      const label = (run) => (viewports.length > 1 ? { ...run, name: `${run.name}@${viewport}` } : run);
      let queue = [...plan.runs];
      while (queue.length > 0) {
        const run = queue.shift();
        const res = await executeSingleRun(label(run), ir, driver, capabilities, options, screenshotCounter, viewport);
        results.push(res);
        allRecordingSteps.push(...res.recordingSteps);
        if (plan.strategy === 'smart' && (res.failedTransition || !res.entered)) queue = replanAfterFailure(ir, results);

        // Automatic trace shrinking on fuzz failure
        if (!res.ok && plan.strategy === 'fuzz' && options.shrink !== false && !shrunkRepro) {
          const probe = { ...options, recordDir: undefined, screenshots: false, _disableScreenshots: true, stopOnFirstFailure: true };
          shrunkRepro = await shrinkTrace(
            label(run),
            async (candidate) =>
              !(await executeSingleRun(candidate, ir, driver, capabilities, probe, screenshotCounter, viewport)).ok,
          );
        }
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

  const runResults = passes.flat();
  const ok = runResults.every((r) => r.ok);
  const totalGeometryFindings = runResults.reduce(
    (sum, r) => sum + r.steps.reduce((s, st) => s + st.audit.findings.length + (st.diff ? st.diff.findings.length : 0), 0),
    0,
  );
  const totalSemanticFailures = runResults.reduce(
    (sum, r) => sum + r.steps.reduce((s, st) => s + st.semantics.failures.length, 0),
    0,
  );
  const executed = passes.map((results) =>
    results.filter((r) => r.entered).map((r) => ({ entryState: r.entryState, transitions: r.completed })),
  );

  return {
    ok,
    app: ir.app,
    strategy: plan.strategy,
    platform: capabilities.platform,
    geometryTier: capabilities.geometryTier,
    stats: { ...measureCoverage(ir, executed), resetCount: runResults.length },
    totalGeometryFindings,
    totalSemanticFailures,
    totalActionFailures: runResults.filter((r) => r.failedTransition || !r.entered).length,
    screenshotsCaptured: screenshotCounter.count,
    durationMs: roundMs(performance.now() - t0),
    runs: runResults.map(({ name, viewport, entryState, ok: runOk, steps, skippedRules, durationMs }) => ({
      name,
      ...(viewport ? { viewport } : {}),
      entryState,
      ok: runOk,
      steps,
      skippedRules,
      durationMs,
    })),
    ...(shrunkRepro ? { shrunkRepro } : {}),
    ...(recording ? { recording: { dir: recording.dir, blobCount: recording.blobCount, stepCount: recording.stepCount } } : {}),
  };
}

const isWarning = (finding) => finding.severity === 'warning';

/** Geometry findings of a step, those of its diff marked as such. */
const stepFindings = (step) => [
  ...step.audit.findings.map((f) => ({ ...f, label: f.kind })),
  ...(step.diff?.findings || []).map((f) => ({ ...f, label: `DIFF:${f.kind}` })),
];

export function formatStateflowReport(result) {
  const status = result.ok ? 'PASS' : 'FAIL';
  const lines = [
    `stateflow [${result.app}] ${status} — strategy=${result.strategy} platform=${result.platform} (${result.geometryTier})`,
    `  coverage: ${result.stats.coveredStates}/${result.stats.reachableStates} states, ${result.stats.coveredTransitions}/${result.stats.reachableTransitions} transitions, ${result.stats.resetCount} reset(s), ${result.durationMs}ms`,
    `  findings: ${result.totalGeometryFindings} geometry, ${result.totalSemanticFailures} semantic, ${result.totalActionFailures || 0} action, ${result.screenshotsCaptured} screenshot(s)`,
  ];

  for (const run of result.runs) {
    if (run.skippedRules && run.skippedRules.length > 0) {
      lines.push(`  skipped (${run.name}): ${run.skippedRules.map((s) => s.rule).join(', ')}`);
    }
    for (const st of run.steps) {
      const findings = stepFindings(st);
      if (st.ok && findings.length === 0) continue; // a passing step can still have warnings
      lines.push(`  ${st.ok ? 'WARN' : 'FAIL'} [${run.name}] -> ${st.state} (via: ${st.via})`);
      for (const sf of stepFailures(st)) {
        lines.push(`    - [${sf.kind === 'ACTION_FAILED' ? 'ACTION' : 'SEMANTIC'}] ${sf.message}`);
      }
      for (const f of findings) {
        lines.push(`    - [${isWarning(f) ? 'warning ' : ''}${f.label}@${f.viewportId}] ${f.message}`);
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
  const failures = new Map();
  const warnings = new Map();
  let total = 0;
  const add = (list, entry) => {
    const key = `${entry.state}|${entry.k}|${entry.vp || ''}|${entry.id || ''}|${entry.msg || ''}`;
    if (!list.has(key)) list.set(key, entry);
  };
  for (const run of result.runs) {
    for (const st of run.steps) {
      const at = { state: st.state, via: st.via };
      for (const sf of stepFailures(st)) {
        total++;
        add(failures, { ...at, k: sf.kind, ...(run.viewport ? { vp: run.viewport } : {}), msg: sf.message });
      }
      for (const f of stepFindings(st)) {
        if (!isWarning(f)) total++;
        add(isWarning(f) ? warnings : failures, { ...at, k: f.label, vp: f.viewportId, id: f.nodeId, m: f.metrics });
      }
    }
  }
  const uniqueFailures = [...failures.values()];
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
    ...(warnings.size > 0 ? { warningCount: warnings.size, warnings: [...warnings.values()].slice(0, maxFailures) } : {}),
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
