#!/usr/bin/env node
// Zero-dependency CLI for Stateflow: run, graph, validate, replay, mcp.

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { formatHtmlReport, formatJunitXml, formatReplayFailures, formatSarif, replayRecording } from '@spatial-check/core';
import { findFlagError } from '@spatial-check/core/flags';
import { formatStateflowHtmlReport } from './html.mjs';
import { formatStateflowJunitXml } from './junit.mjs';
import { startStateflowMcpServer } from './mcp.mjs';
import { exportMermaid } from './mermaid.mjs';
import { parseStateflowFile } from './parser.mjs';
import { planExecution } from './planner.mjs';
import { formatStateflowCompact, formatStateflowReport, runStateflow } from './runner.mjs';
import { formatStateflowSarif } from './sarif.mjs';

const USAGE = `stateflow — Declarative .ui state-based testing & visual verification

Usage:
  stateflow run <spec.ui> [--strategy smart|all-paths|explicit|fuzz] [--flow <name>] [--fuzz <N>] [--seed <S>] [--expand-aliases] [--base-url <url>] [--cdp <url>] [--hooks <file.mjs>] [--action-timeout <ms>] [--assert-timeout <ms>] [--screenshots] [--screenshot-dir <dir>] [--record <dir>] [--json|--compact] [--html <out.html>] [--junit <out.xml>] [--sarif <out.sarif>]
  stateflow graph <spec.ui> [--mermaid|--ir|--plan] [--strategy smart|all-paths|explicit|fuzz] [--expand-aliases]
  stateflow validate <spec.ui> [--json]
  stateflow replay <dir> [--json|--compact] [--html <out.html>] [--junit <out.xml>] [--sarif <out.sarif>]
  stateflow mcp
`;

const BOOL_FLAGS = new Set(['json', 'compact', 'help', 'mermaid', 'ir', 'plan', 'screenshots', 'expand-aliases']);

const STRATEGIES = ['smart', 'all-paths', 'explicit', 'fuzz'];
const PLAN_FLAGS = { strategy: { oneOf: STRATEGIES }, flow: 'text', fuzz: 'number', seed: 'integer', 'expand-aliases': 'bool' };
const REPORT_FLAGS = { json: 'bool', compact: 'bool', html: 'file', junit: 'file', sarif: 'file' };
const COMMAND_FLAGS = {
  run: {
    ...PLAN_FLAGS,
    'base-url': 'text',
    cdp: 'text',
    hooks: 'file',
    'action-timeout': 'number',
    'assert-timeout': 'integer',
    screenshots: 'bool',
    'screenshot-dir': 'file',
    record: 'file',
    ...REPORT_FLAGS,
  },
  graph: { mermaid: 'bool', ir: 'bool', plan: 'bool', ...PLAN_FLAGS },
  validate: { json: 'bool', 'expand-aliases': 'bool' },
  replay: REPORT_FLAGS,
  mcp: {},
};

/** `--flow` implies `explicit` and `--fuzz` implies `fuzz`; a contradicting `--strategy` is an error. */
function resolveStrategy(flags) {
  const implied = flags.fuzz ? 'fuzz' : flags.flow ? 'explicit' : null;
  if (flags.fuzz && flags.flow) return { error: '--fuzz cannot be combined with --flow' };
  if (implied && flags.strategy && flags.strategy !== implied) {
    return { error: `--${flags.fuzz ? 'fuzz' : 'flow'} cannot be combined with --strategy ${flags.strategy}` };
  }
  return { strategy: implied || flags.strategy || 'smart' };
}

export function parseStateflowFlags(args) {
  const positional = [];
  const flags = {};
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a.startsWith('--')) {
      const eqIdx = a.indexOf('=');
      if (eqIdx > 2) {
        const key = a.slice(2, eqIdx);
        flags[key] = a.slice(eqIdx + 1);
        continue;
      }
      const key = a.slice(2);
      if (BOOL_FLAGS.has(key)) {
        flags[key] = true;
      } else if (i + 1 < args.length && !args[i + 1].startsWith('--')) {
        flags[key] = args[++i];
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

function writeReportFile(filePath, content) {
  const resolved = path.resolve(filePath);
  fs.mkdirSync(path.dirname(resolved), { recursive: true });
  fs.writeFileSync(resolved, content, 'utf8');
}

export async function runStateflowCli(argv, io = {}) {
  const stdout = io.stdout || process.stdout;
  const stderr = io.stderr || process.stderr;
  const driverFactory =
    io.createDriver ||
    (async (cfg) => {
      try {
        const { createWebDriver } = await import('@spatial-check/driver-web');
        return createWebDriver(cfg);
      } catch (err) {
        if (err && (err.code === 'ERR_MODULE_NOT_FOUND' || err.code === 'MODULE_NOT_FOUND')) {
          throw new Error(
            'Web/Electron driver "@spatial-check/driver-web" is not installed. Run: npm install -D @spatial-check/driver-web playwright',
          );
        }
        throw err;
      }
    });
  const { positional, flags } = parseStateflowFlags(argv);
  const cmd = positional[0];

  if (!cmd || flags.help || cmd === 'help') {
    stdout.write(USAGE);
    return 0;
  }

  const resolved = resolveStrategy(flags);
  const flagError = Object.hasOwn(COMMAND_FLAGS, cmd) ? findFlagError(cmd, flags, COMMAND_FLAGS[cmd]) || resolved.error : null;
  if (flagError) {
    stderr.write(`Error: ${flagError}\n`);
    return 2;
  }
  const { strategy } = resolved;

  if (cmd === 'mcp') {
    startStateflowMcpServer();
    return null;
  }

  if (cmd === 'validate') {
    const specFile = positional[1];
    if (!specFile) {
      stderr.write('Error: stateflow validate requires <spec.ui>\n');
      return 2;
    }
    const ir = parseStateflowFile(specFile, { expandVerbCombos: Boolean(flags['expand-aliases']) });
    const val = ir.validation || { valid: true, errors: [], warnings: [] };
    if (flags.json) {
      stdout.write(JSON.stringify({ app: ir.app, states: Object.keys(ir.states).length, transitions: ir.transitions.length, ...val }, null, 2) + '\n');
    } else {
      const status = val.valid ? 'VALID' : 'INVALID';
      stdout.write(`stateflow [validate] ${status} — ${ir.app} (${Object.keys(ir.states).length} states, ${ir.transitions.length} transitions)\n`);
      for (const e of val.errors) stdout.write(`  ERROR: ${e}\n`);
      for (const w of val.warnings) stdout.write(`  WARN:  ${w}\n`);
    }
    return val.valid ? 0 : 1;
  }

  if (cmd === 'graph') {
    const specFile = positional[1];
    if (!specFile) {
      stderr.write('Error: stateflow graph requires <spec.ui>\n');
      return 2;
    }
    const ir = parseStateflowFile(specFile, { expandVerbCombos: Boolean(flags['expand-aliases']) });
    if (flags.ir) {
      stdout.write(JSON.stringify(ir, null, 2) + '\n');
    } else if (flags.plan) {
      const plan = planExecution(ir, {
        strategy,
        steps: flags.fuzz ? Number(flags.fuzz) : undefined,
        seed: flags.seed ? Number(flags.seed) : undefined,
        flowName: flags.flow,
      });
      stdout.write(JSON.stringify(plan, null, 2) + '\n');
    } else {
      stdout.write(exportMermaid(ir));
    }
    return 0;
  }

  if (cmd === 'run') {
    const specFile = positional[1];
    if (!specFile) {
      stderr.write('Error: stateflow run requires <spec.ui>\n');
      return 2;
    }
    const ir = parseStateflowFile(specFile, { expandVerbCombos: Boolean(flags['expand-aliases']) });
    if (flags['base-url']) ir.baseUrl = String(flags['base-url']);

    let hooks = {};
    if (flags.hooks && typeof flags.hooks === 'string') {
      const mod = await import(pathToFileURL(path.resolve(flags.hooks)).href);
      hooks = mod.default || mod.hooks || mod;
    }

    const driver = await driverFactory({
      cdpUrl: flags.cdp,
      ...(flags['action-timeout'] ? { actionTimeoutMs: Number(flags['action-timeout']) } : {}),
    });
    const result = await runStateflow(ir, driver, {
      strategy,
      flowName: flags.flow,
      steps: flags.fuzz ? Number(flags.fuzz) : undefined,
      seed: flags.seed ? Number(flags.seed) : undefined,
      screenshots: Boolean(flags.screenshots),
      screenshotDir: typeof flags['screenshot-dir'] === 'string' ? flags['screenshot-dir'] : undefined,
      recordDir: typeof flags.record === 'string' ? flags.record : undefined,
      hooks,
      assertTimeoutMs: flags['assert-timeout'] ? Number(flags['assert-timeout']) : undefined,
    });

    if (flags.html) {
      writeReportFile(flags.html, formatStateflowHtmlReport(result, { ir }));
    }
    if (flags.junit) {
      writeReportFile(flags.junit, formatStateflowJunitXml(result));
    }
    if (flags.sarif) {
      writeReportFile(flags.sarif, formatStateflowSarif(result, { ir, specPath: specFile }));
    }

    if (flags.json) {
      stdout.write(JSON.stringify(result, null, 2) + '\n');
    } else if (flags.compact) {
      stdout.write(formatStateflowCompact(result) + '\n');
    } else {
      stdout.write(formatStateflowReport(result) + '\n');
    }
    return result.ok ? 0 : 1;
  }

  if (cmd === 'replay') {
    const dir = positional[1];
    if (!dir) {
      stderr.write('Error: stateflow replay requires <dir>\n');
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
      writeReportFile(flags.sarif, formatSarif(result, { artifactUri: path.join(dir, 'journey.json'), toolName: 'stateflow' }));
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
        }) + '\n',
      );
    } else {
      stdout.write(
        `stateflow [replay] ${result.ok ? 'PASS' : 'FAIL'} — ${result.name} (${result.steps.length} step(s), ${result.verifiedBlobs} SHA-256 blob(s), ${result.totalFindings} finding(s), ${result.totalFailures} recorded failure(s), ${result.durationMs}ms)\n`,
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
  runStateflowCli(process.argv.slice(2))
    .then((code) => {
      if (typeof code === 'number') process.exitCode = code;
    })
    .catch((err) => {
      process.stderr.write(`stateflow error: ${err instanceof Error ? err.message : String(err)}\n`);
      process.exitCode = 2;
    });
}
