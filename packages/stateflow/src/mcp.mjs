#!/usr/bin/env node
// Zero-dependency stdio JSON-RPC 2.0 MCP server for Stateflow (.ui specs).
// Exposes: stateflow_validate, stateflow_graph, stateflow_run.

import fs from 'node:fs';
import readline from 'node:readline';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { exportMermaid } from './mermaid.mjs';
import { parseStateflow, parseStateflowFile } from './parser.mjs';
import { planExecution } from './planner.mjs';
import { formatStateflowCompact, runStateflow } from './runner.mjs';

const PKG_VERSION = JSON.parse(
  fs.readFileSync(new URL('../package.json', import.meta.url), 'utf8'),
).version;
const SERVER_INFO = { name: 'stateflow', version: PKG_VERSION };
const PROTOCOL_VERSION = '2024-11-05';

export const STATEFLOW_MCP_TOOLS = [
  {
    name: 'stateflow_validate',
    description: 'Parse and statically validate a .ui Stateflow spec (either specPath or inline source). Returns states, transition count, errors, and reachability warnings.',
    inputSchema: {
      type: 'object',
      properties: {
        specPath: { type: 'string', description: 'Path to a .ui spec file' },
        source: { type: 'string', description: 'Inline .ui Stateflow DSL source' },
        expandVerbCombos: { type: 'boolean', description: 'Expand inline click|tap combos into separate edges' },
      },
    },
  },
  {
    name: 'stateflow_graph',
    description: 'Compile a .ui Stateflow spec into a Mermaid stateDiagram-v2, canonical JSON StateGraphIR, or generated test execution plan.',
    inputSchema: {
      type: 'object',
      properties: {
        specPath: { type: 'string', description: 'Path to a .ui spec file' },
        source: { type: 'string', description: 'Inline .ui Stateflow DSL source' },
        format: { type: 'string', enum: ['mermaid', 'ir', 'plan'], description: 'Output format (default: mermaid)' },
        strategy: { type: 'string', enum: ['smart', 'all-paths', 'explicit', 'fuzz'], description: 'Planner strategy when format=plan' },
        expandVerbCombos: { type: 'boolean' },
      },
    },
  },
  {
    name: 'stateflow_run',
    description: 'Execute a .ui Stateflow spec against a live Web/Electron app using the dual fast oracle (geometry + semantics + transition diff + failure screenshots) and return a compact token-efficient report.',
    inputSchema: {
      type: 'object',
      properties: {
        specPath: { type: 'string', description: 'Path to a .ui spec file' },
        source: { type: 'string', description: 'Inline .ui Stateflow DSL source' },
        baseUrl: { type: 'string', description: 'Override base URL from the spec' },
        cdpUrl: { type: 'string', description: 'Optional Electron/Tauri CDP endpoint (http://127.0.0.1:9222)' },
        strategy: { type: 'string', enum: ['smart', 'all-paths', 'explicit', 'fuzz'], description: 'Planning strategy (default: smart)' },
        flowName: { type: 'string', description: 'Flow name when strategy=explicit' },
        fuzzSteps: { type: 'number', description: 'Number of random steps when strategy=fuzz' },
        actionTimeoutMs: { type: 'number', description: 'How long to wait for each action target (default: 10000)' },
          assertTimeoutMs: { type: 'number', description: 'How long `see` / `not see` may take to become true (default: 3000)' },
          seed: { type: 'number', description: 'Deterministic PRNG seed for fuzz mode' },
        screenshots: { type: 'boolean', description: 'Capture screenshots on every state (default: failure & opt-in only)' },
        screenshotDir: { type: 'string', description: 'Directory for captured screenshots' },
        recordDir: { type: 'string', description: 'Optional directory to save SHA-256 offline recording' },
      },
    },
  },
];

function loadIrFromArgs(args) {
  const opts = { expandVerbCombos: Boolean(args?.expandVerbCombos) };
  if (args?.specPath && typeof args.specPath === 'string') {
    return parseStateflowFile(args.specPath, opts);
  }
  if (args?.source && typeof args.source === 'string') {
    return parseStateflow(args.source, opts);
  }
  throw new Error('Provide either specPath or source');
}

export function createStateflowMcpHandler(options = {}) {
  const driverFactory =
    options.createDriver ||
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

  async function callTool(name, args = {}) {
    try {
      if (name === 'stateflow_validate') {
        const ir = loadIrFromArgs(args);
        const summary = {
          valid: Boolean(ir.validation?.valid),
          app: ir.app,
          viewports: ir.viewports,
          states: Object.keys(ir.states),
          transitionCount: ir.transitions.length,
          flowCount: ir.flows.length,
          errors: ir.validation?.errors || [],
          warnings: ir.validation?.warnings || [],
        };
        return { content: [{ type: 'text', text: JSON.stringify(summary) }], isError: false };
      }

      if (name === 'stateflow_graph') {
        const ir = loadIrFromArgs(args);
        const fmt = args?.format || 'mermaid';
        if (fmt === 'ir') {
          return { content: [{ type: 'text', text: JSON.stringify(ir, null, 2) }], isError: false };
        }
        if (fmt === 'plan') {
          const plan = planExecution(ir, { strategy: args?.strategy || 'smart' });
          return { content: [{ type: 'text', text: JSON.stringify(plan, null, 2) }], isError: false };
        }
        return { content: [{ type: 'text', text: exportMermaid(ir) }], isError: false };
      }

      if (name === 'stateflow_run') {
        const ir = loadIrFromArgs(args);
        if (args?.baseUrl) ir.baseUrl = args.baseUrl;
        const driver = await driverFactory({
          cdpUrl: args?.cdpUrl,
          ...(args?.actionTimeoutMs ? { actionTimeoutMs: args.actionTimeoutMs } : {}),
        });
        const result = await runStateflow(ir, driver, {
          strategy: args?.strategy || (args?.fuzzSteps ? 'fuzz' : 'smart'),
          flowName: args?.flowName,
          steps: args?.fuzzSteps,
          seed: args?.seed,
          screenshots: Boolean(args?.screenshots),
          screenshotDir: args?.screenshotDir,
          recordDir: args?.recordDir,
          assertTimeoutMs: args?.assertTimeoutMs,
        });
        return { content: [{ type: 'text', text: formatStateflowCompact(result) }], isError: false };
      }

      return {
        content: [{ type: 'text', text: JSON.stringify({ ok: false, error: `Unknown tool: ${name}` }) }],
        isError: true,
      };
    } catch (err) {
      return {
        content: [{ type: 'text', text: JSON.stringify({ ok: false, error: err instanceof Error ? err.message : String(err) }) }],
        isError: true,
      };
    }
  }

  async function handleMessage(msg) {
    if (!msg || typeof msg !== 'object') {
      return { jsonrpc: '2.0', id: null, error: { code: -32600, message: 'Invalid Request' } };
    }
    const { id, method, params } = msg;
    const isNotification = id === undefined;

    if (method === 'initialize') {
      return {
        jsonrpc: '2.0',
        id,
        result: { protocolVersion: PROTOCOL_VERSION, capabilities: { tools: {} }, serverInfo: SERVER_INFO },
      };
    }
    if (method === 'notifications/initialized' || method === 'notifications/cancelled') return null;
    if (method === 'ping') return { jsonrpc: '2.0', id, result: {} };
    if (method === 'tools/list') return { jsonrpc: '2.0', id, result: { tools: STATEFLOW_MCP_TOOLS } };
    if (method === 'tools/call') {
      const result = await callTool(params?.name, params?.arguments);
      return { jsonrpc: '2.0', id, result };
    }
    if (isNotification) return null;
    return { jsonrpc: '2.0', id, error: { code: -32601, message: `Method not found: ${method}` } };
  }

  return { handleMessage };
}

export function startStateflowMcpServer(input = process.stdin, output = process.stdout, options = {}) {
  const handler = createStateflowMcpHandler(options);
  const rl = readline.createInterface({ input, crlfDelay: Infinity });
  let chain = Promise.resolve();

  rl.on('line', (line) => {
    const trimmed = line.trim();
    if (!trimmed) return;
    chain = chain.then(async () => {
      let msg;
      try {
        msg = JSON.parse(trimmed);
      } catch {
        output.write(JSON.stringify({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } }) + '\n');
        return;
      }
      const res = await handler.handleMessage(msg);
      if (res) output.write(JSON.stringify(res) + '\n');
    });
  });

  return { handler, rl };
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
  startStateflowMcpServer();
}
