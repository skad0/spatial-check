#!/usr/bin/env node
// Zero-dependency CLI for spatial-check: audit, diff, replay, mcp.

import fs from 'node:fs';
import { pathToFileURL } from 'node:url';
import { diff } from './diff.mjs';
import { formatCompactForAgent, formatReport } from './format.mjs';
import { startMcpServer } from './mcp.mjs';
import { auditPage, launchChromium } from './playwright.mjs';
import { replayRecording } from './recordings.mjs';

const USAGE = `spatial-check — Geometry-first visual verification

Usage:
  spatial-check audit <url> [--viewports 1280,768,390] [--height 900] [--min-target 24] [--forbidden <regex>] [--fail-on kind1,kind2] [--json|--compact]
  spatial-check diff <before.json> <after.json> [--fail-on kind1,kind2] [--json|--compact]
  spatial-check replay <dir> [--json|--compact]
  spatial-check mcp
`;

function parseFlags(args) {
  const positional = [];
  const flags = {};
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a.startsWith('--')) {
      const key = a.slice(2);
      if (key === 'json' || key === 'compact' || key === 'help') {
        flags[key] = true;
      } else if (i + 1 < args.length && !args[i + 1].startsWith('--')) {
        const val = args[++i];
        if (key === 'forbidden') {
          flags.forbidden = flags.forbidden || [];
          flags.forbidden.push(val);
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

function printOutput(report, flags, stdout) {
  if (flags.json) {
    stdout.write(JSON.stringify(report, null, 2) + '\n');
  } else if (flags.compact) {
    stdout.write(formatCompactForAgent(report) + '\n');
  } else {
    stdout.write(formatReport(report) + '\n');
  }
}

export async function runCli(argv, io = {}) {
  const stdout = io.stdout || process.stdout;
  const stderr = io.stderr || process.stderr;
  const { positional, flags } = parseFlags(argv);
  const cmd = positional[0];

  if (!cmd || flags.help || cmd === 'help') {
    stdout.write(USAGE);
    return 0;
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
    const viewports = flags.viewports
      ? String(flags.viewports)
          .split(',')
          .map((v) => Number(v.trim()))
          .filter((n) => Number.isFinite(n) && n > 0)
      : [1280, 390];
    const height = flags.height ? Number(flags.height) : 900;
    const minTargetPx = flags['min-target'] ? Number(flags['min-target']) : null;
    const forbiddenText = flags.forbidden || null;

    const browser = await launchChromium();
    try {
      const page = await browser.newPage({ viewport: { width: viewports[0] || 1280, height } });
      await page.goto(url, { waitUntil: 'load', timeout: 20000 });
      const report = await auditPage(page, {
        viewports,
        height,
        ...(minTargetPx ? { minTargetPx } : {}),
        ...(forbiddenText ? { forbiddenText } : {}),
      });
      printOutput(report, flags, stdout);
      return shouldFail(report, flags['fail-on']) ? 1 : 0;
    } finally {
      await browser.close();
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
    if (flags.json) {
      stdout.write(JSON.stringify(result, null, 2) + '\n');
    } else if (flags.compact) {
      stdout.write(
        JSON.stringify({
          ok: result.ok,
          name: result.name,
          blobs: result.verifiedBlobs,
          totalFindings: result.totalFindings,
          ms: result.durationMs,
          steps: result.steps.map((s) => ({ name: s.name, ok: s.ok, findings: s.audit.findings.length })),
        }) + '\n',
      );
    } else {
      const status = result.ok ? 'PASS' : 'FAIL';
      stdout.write(
        `spatial-check [replay] ${status} — ${result.name} (${result.steps.length} step(s), ${result.verifiedBlobs} verified SHA-256 blob(s), ${result.totalFindings} finding(s), ${result.durationMs}ms)\n`,
      );
      for (const s of result.steps) {
        if (!s.ok) {
          stdout.write(`\nStep "${s.name}":\n${formatReport(s.audit)}\n`);
          if (s.diff && !s.diff.ok) stdout.write(`${formatReport(s.diff)}\n`);
        }
      }
    }
    return result.ok ? 0 : 1;
  }

  stderr.write(`Unknown command: ${cmd}\n${USAGE}`);
  return 2;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  runCli(process.argv.slice(2))
    .then((code) => {
      if (typeof code === 'number') process.exitCode = code;
    })
    .catch((err) => {
      process.stderr.write(`spatial-check error: ${err instanceof Error ? err.message : String(err)}\n`);
      process.exitCode = 2;
    });
}
