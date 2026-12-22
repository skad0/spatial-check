#!/usr/bin/env node
// Zero-dependency CLI for spatial-check: audit, capture, record, diff, replay, mcp.

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { AUDIT_KINDS, audit, roundPx } from './audit.mjs';
import { DIFF_KINDS, diff } from './diff.mjs';
import { findFlagError } from './flags.mjs';
import { formatCompactForAgent, formatReplayFailures, formatReport } from './format.mjs';
import { formatHtmlReport } from './html.mjs';
import { formatJunitXml } from './junit.mjs';
import { startMcpServer } from './mcp.mjs';
import { auditPage, capture, launchChromium } from './playwright.mjs';
import { replayRecording, saveRecording } from './recordings.mjs';
import { formatSarif } from './sarif.mjs';

const USAGE = `spatial-check — Geometry-first visual verification

Usage:
  spatial-check audit <url> [--viewports 1280,768,390] [--height 900] [--wait-for <sel>] [--ignore <sel>] [--min-target 24] [--forbidden <regex>] [--fail-on kind1,kind2] [--json|--compact] [--html <out.html>] [--junit <out.xml>] [--sarif <out.sarif>]
  spatial-check capture <url> [--out <file.json>] [--viewports 1280,768,390] [--height 900] [--wait-for <sel>] [--ignore <sel>]
  spatial-check record <url> --out <dir> [--name <name>] [--viewports 1280,768,390] [--height 900] [--wait-for <sel>] [--ignore <sel>] [--json]
  spatial-check diff <before.json> <after.json> [--fail-on kind1,kind2] [--json|--compact] [--html <out.html>] [--junit <out.xml>] [--sarif <out.sarif>]
  spatial-check replay <dir> [--json|--compact] [--html <out.html>] [--junit <out.xml>] [--sarif <out.sarif>]
  spatial-check mcp
`;

const MULTI_VALUE_FLAGS = new Set(['forbidden', 'ignore']);
const BOOLEAN_FLAGS = new Set(['json', 'compact', 'help']);

const PAGE_FLAGS = { viewports: 'widths', height: 'number', 'wait-for': 'text', ignore: 'list' };
const REPORT_FLAGS = { json: 'bool', compact: 'bool', html: 'file', junit: 'file', sarif: 'file' };
const COMMAND_FLAGS = {
  audit: { ...PAGE_FLAGS, 'min-target': 'number', forbidden: 'list', 'fail-on': { listOf: AUDIT_KINDS }, ...REPORT_FLAGS },
  capture: { out: 'file', ...PAGE_FLAGS },
  record: { out: 'file', name: 'text', ...PAGE_FLAGS, json: 'bool' },
  diff: { 'fail-on': { listOf: DIFF_KINDS }, ...REPORT_FLAGS },
  replay: REPORT_FLAGS,
  mcp: {},
};

export function parseFlags(args) {
  const positional = [];
  const flags = {};
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a.startsWith('--')) {
      const eqIdx = a.indexOf('=');
      if (eqIdx > 2) {
        const key = a.slice(2, eqIdx);
        const val = a.slice(eqIdx + 1);
        if (MULTI_VALUE_FLAGS.has(key)) {
          flags[key] = flags[key] || [];
          flags[key].push(val);
        } else {
          flags[key] = val;
        }
        continue;
      }
      const key = a.slice(2);
      if (BOOLEAN_FLAGS.has(key)) {
        flags[key] = true;
      } else if (i + 1 < args.length && !args[i + 1].startsWith('--')) {
        const val = args[++i];
        if (MULTI_VALUE_FLAGS.has(key)) {
          flags[key] = flags[key] || [];
          flags[key].push(val);
        } else {
          flags[key] = val;
        }
      } else {
        flags[key] = true;
      }
    } else if (a === '-h') {
      flags.help = true;
    } else {
      positional.push(a);
    }
  }
  return { positional, flags };
}

function parseViewportsFlag(flagVal) {
  return flagVal
    ? String(flagVal)
        .split(',')
        .map((v) => Number(v.trim()))
        .filter((n) => Number.isFinite(n) && n > 0)
    : [1280, 390];
}

function shouldFail(report, failOnStr) {
  if (!failOnStr) return !report.ok;
  const set = new Set(
    String(failOnStr)
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean),
  );
  return (report.findings || []).some((f) => set.has(f.kind));
}

function writeReportFile(filePath, content) {
  const resolved = path.resolve(filePath);
  fs.mkdirSync(path.dirname(resolved), { recursive: true });
  fs.writeFileSync(resolved, content, 'utf8');
}

function printOutput(report, flags, stdout) {
  if (flags.json) {
    stdout.write(JSON.stringify(report, null, 2) + '\n');
  } else if (flags.compact) {
    stdout.write(formatCompactForAgent(report) + '\n');
  } else {
    stdout.write(formatReport(report) + '\n');
  }
}

async function openAndWait(browser, url, width, height, waitForSelector) {
  const page = await browser.newPage({ viewport: { width: width || 1280, height } });
  await page.goto(url, { waitUntil: 'load', timeout: 20000 });
  if (waitForSelector && typeof page.waitForSelector === 'function') {
    await page.waitForSelector(waitForSelector, { state: 'visible', timeout: 15000 });
  }
  return page;
}

export async function runCli(argv, io = {}) {
  const stdout = io.stdout || process.stdout;
  const stderr = io.stderr || process.stderr;
  const launch = io.launchBrowser || launchChromium;
  const { positional, flags } = parseFlags(argv);
  const cmd = positional[0];

  if (!cmd || flags.help || cmd === 'help') {
    stdout.write(USAGE);
    return 0;
  }

  const flagError = Object.hasOwn(COMMAND_FLAGS, cmd) ? findFlagError(cmd, flags, COMMAND_FLAGS[cmd]) : null;
  if (flagError) {
    stderr.write(`Error: ${flagError}\n`);
    return 2;
  }

  if (cmd === 'mcp') {
    startMcpServer();
    return null; // keeps event loop running on stdio
  }

  if (cmd === 'audit') {
    const url = positional[1];
    if (!url) {
      stderr.write('Error: spatial-check audit requires a <url>\n');
      return 2;
    }
    const viewports = parseViewportsFlag(flags.viewports);
    const height = flags.height ? Number(flags.height) : 900;
    const minTargetPx = flags['min-target'] ? Number(flags['min-target']) : null;
    const forbiddenText = flags.forbidden || null;
    const ignoreSelectors = flags.ignore || null;
    const auditOpts = {
      viewports,
      height,
      ...(ignoreSelectors ? { ignoreSelectors } : {}),
      ...(minTargetPx ? { minTargetPx } : {}),
      ...(forbiddenText ? { forbiddenText } : {}),
    };

    const browser = await launch();
    try {
      const page = await openAndWait(browser, url, viewports[0], height, flags['wait-for']);
      let report;
      if (flags.html) {
        const t0 = performance.now();
        const snapshots = await capture(page, auditOpts);
        report = audit(snapshots, auditOpts);
        report.durationMs = roundPx(performance.now() - t0);
        writeReportFile(flags.html, formatHtmlReport(report, { snapshots, title: url }));
      } else {
        report = await auditPage(page, auditOpts);
      }
      if (flags.junit) {
        writeReportFile(flags.junit, formatJunitXml(report, { suiteName: url }));
      }
      if (flags.sarif) {
        writeReportFile(flags.sarif, formatSarif(report, { artifactUri: url }));
      }
      printOutput(report, flags, stdout);
      return shouldFail(report, flags['fail-on']) ? 1 : 0;
    } finally {
      await browser.close().catch(() => {});
    }
  }

  if (cmd === 'capture') {
    const url = positional[1];
    if (!url) {
      stderr.write('Error: spatial-check capture requires a <url>\n');
      return 2;
    }
    const viewports = parseViewportsFlag(flags.viewports);
    const height = flags.height ? Number(flags.height) : 900;
    const ignoreSelectors = flags.ignore || null;

    const browser = await launch();
    try {
      const page = await openAndWait(browser, url, viewports[0], height, flags['wait-for']);
      const snapshots = await capture(page, {
        viewports,
        height,
        ...(ignoreSelectors ? { ignoreSelectors } : {}),
      });
      const payload = JSON.stringify(snapshots, null, 2) + '\n';
      if (flags.out && typeof flags.out === 'string') {
        fs.mkdirSync(path.dirname(path.resolve(flags.out)), { recursive: true });
        fs.writeFileSync(flags.out, payload, 'utf8');
        stdout.write(`Captured ${snapshots.length} viewport snapshot(s) -> ${flags.out}\n`);
      } else {
        stdout.write(payload);
      }
      return 0;
    } finally {
      await browser.close().catch(() => {});
    }
  }

  if (cmd === 'record') {
    const url = positional[1];
    const outDir = flags.out;
    if (!url || !outDir || typeof outDir !== 'string') {
      stderr.write('Error: spatial-check record requires <url> --out <dir>\n');
      return 2;
    }
    const viewports = parseViewportsFlag(flags.viewports);
    const height = flags.height ? Number(flags.height) : 900;
    const ignoreSelectors = flags.ignore || null;
    const name = typeof flags.name === 'string' && flags.name ? flags.name : 'recorded-page';

    const browser = await launch();
    try {
      const page = await openAndWait(browser, url, viewports[0], height, flags['wait-for']);
      const snapshots = await capture(page, {
        viewports,
        height,
        ...(ignoreSelectors ? { ignoreSelectors } : {}),
      });
      const saved = saveRecording(outDir, {
        name,
        url,
        steps: [{ name: 'initial', snapshots }],
      });
      if (flags.json) {
        stdout.write(JSON.stringify(saved, null, 2) + '\n');
      } else {
        stdout.write(
          `Recorded "${name}" (${saved.stepCount} step(s), ${saved.blobCount} SHA-256 blob(s)) -> ${saved.dir}\n`,
        );
      }
      return 0;
    } finally {
      await browser.close().catch(() => {});
    }
  }

  if (cmd === 'diff') {
    const beforeFile = positional[1];
    const afterFile = positional[2];
    if (!beforeFile || !afterFile) {
      stderr.write('Error: spatial-check diff requires <before.json> <after.json>\n');
      return 2;
    }
    const beforeData = JSON.parse(fs.readFileSync(beforeFile, 'utf8'));
    const afterData = JSON.parse(fs.readFileSync(afterFile, 'utf8'));
    const report = diff(beforeData, afterData);
    if (flags.html) {
      const snaps = Array.isArray(afterData) ? afterData : [afterData];
      writeReportFile(
        flags.html,
        formatHtmlReport(report, {
          snapshots: snaps,
          title: `${path.basename(beforeFile)} → ${path.basename(afterFile)}`,
        }),
      );
    }
    if (flags.junit) {
      writeReportFile(
        flags.junit,
        formatJunitXml(report, { suiteName: `spatial-check:diff:${path.basename(beforeFile)}->${path.basename(afterFile)}` }),
      );
    }
    if (flags.sarif) {
      writeReportFile(flags.sarif, formatSarif(report, { artifactUri: afterFile }));
    }
    printOutput(report, flags, stdout);
    return shouldFail(report, flags['fail-on']) ? 1 : 0;
  }

  if (cmd === 'replay') {
    const dir = positional[1];
    if (!dir) {
      stderr.write('Error: spatial-check replay requires a <dir>\n');
      return 2;
    }
    const result = replayRecording(dir);
    if (flags.html) {
      writeReportFile(flags.html, formatHtmlReport(result, { title: result.name }));
    }
    if (flags.junit) {
      writeReportFile(flags.junit, formatJunitXml(result, { suiteName: result.name }));
    }
    if (flags.sarif) {
      writeReportFile(flags.sarif, formatSarif(result, { artifactUri: path.join(dir, 'journey.json') }));
    }
    if (flags.json) {
      stdout.write(JSON.stringify(result, null, 2) + '\n');
    } else if (flags.compact) {
      stdout.write(
        JSON.stringify({
          ok: result.ok,
          name: result.name,
          blobs: result.verifiedBlobs,
          totalFindings: result.totalFindings,
          totalFailures: result.totalFailures,
          ms: result.durationMs,
          steps: result.steps.map((s) => ({ name: s.name, ok: s.ok, findings: s.audit.findings.length, ...(s.failures ? { failures: s.failures } : {}) })),
        }) + '\n',
      );
    } else {
      const status = result.ok ? 'PASS' : 'FAIL';
      stdout.write(
        `spatial-check [replay] ${status} — ${result.name} (${result.steps.length} step(s), ${result.verifiedBlobs} verified SHA-256 blob(s), ${result.totalFindings} finding(s), ${result.totalFailures} recorded failure(s), ${result.durationMs}ms)\n`,
      );
      if (!result.ok) stdout.write(`\n${formatReplayFailures(result)}\n`);
    }
    return result.ok ? 0 : 1;
  }

  stderr.write(`Unknown command: ${cmd}\n${USAGE}`);
  return 2;
}

function isDirectEntry(metaUrl) {
  if (!process.argv[1]) return false;
  try {
    return fs.realpathSync(process.argv[1]) === fs.realpathSync(fileURLToPath(metaUrl));
  } catch {
    return metaUrl === pathToFileURL(process.argv[1]).href;
  }
}

if (isDirectEntry(import.meta.url)) {
  runCli(process.argv.slice(2))
    .then((code) => {
      if (typeof code === 'number') process.exitCode = code;
    })
    .catch((err) => {
      process.stderr.write(`spatial-check error: ${err instanceof Error ? err.message : String(err)}\n`);
      process.exitCode = 2;
    });
}
