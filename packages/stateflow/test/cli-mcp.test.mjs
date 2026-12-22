import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import readline from 'node:readline';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';

import { createStateflowMcpHandler, runStateflowCli } from '../src/index.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '../../..');
const checkoutSpec = path.join(repoRoot, 'examples/specs/checkout.ui');
const journeySpec = path.join(repoRoot, 'examples/specs/journey.ui');
const mcpScript = path.join(repoRoot, 'packages/stateflow/src/mcp.mjs');

function makeBuffer() {
  let buf = '';
  return {
    write(chunk) {
      buf += String(chunk);
    },
    text() {
      return buf;
    },
  };
}

function makeJourneyMockDriver({ simulateBrokenPopover = true } = {}) {
  let state = 'Idle';
  return {
    capabilities: {
      platform: 'web',
      supportsViewportResize: true,
      supportsHover: true,
      supportsTouchTap: true,
      geometryTier: 'tier2-full-layout',
    },
    async start() {},
    async stop() {},
    async reset() {
      state = 'Idle';
    },
    async perform(step) {
      if (step.target?.text === 'Open broken menu') state = 'BrokenMenu';
      else if (step.target?.text === 'Fix menu') state = 'FixedMenu';
    },
    async observeSemantics() {
      const base = [
        { role: 'button', name: 'Open broken menu', text: 'Open broken menu', visible: true },
        { role: 'button', name: 'Fix menu', text: 'Fix menu', visible: true },
      ];
      if (state === 'BrokenMenu' || state === 'FixedMenu') {
        base.push(
          { role: 'menu', name: 'Action menu', text: '', visible: true },
          { role: 'menuitem', name: 'Rename', text: 'Rename', visible: true },
          { role: 'menuitem', name: 'Archive', text: 'Archive', visible: true },
          { role: 'menuitem', name: 'Delete', text: 'Delete', visible: true },
        );
      }
      return base;
    },
    async observeGeometry(viewports) {
      return (viewports || [1280, 390]).map((w) => {
        const nodes = [
          {
            id: '[data-testid="action-bar"]',
            parentId: null,
            tag: 'section',
            role: null,
            label: 'action-bar',
            rect: { x: 24, y: 24, w: 320, h: 52 },
            viewportRect: { x: 24, y: 24, w: 320, h: 52 },
            display: 'flex',
            position: 'relative',
            overflow: state === 'BrokenMenu' && simulateBrokenPopover ? 'hidden' : 'visible',
            overflowX: state === 'BrokenMenu' && simulateBrokenPopover ? 'hidden' : 'visible',
            overflowY: state === 'BrokenMenu' && simulateBrokenPopover ? 'hidden' : 'visible',
            scrollWidth: 320,
            clientWidth: 320,
            scrollHeight: 52,
            clientHeight: 52,
            isLeaf: false,
            isInteractive: false,
            isPopover: false,
            isFloating: false,
            ignored: false,
            peerGroup: null,
            gridRow: null,
            gridCol: null,
            gridRowTrackPx: null,
            textSnippet: '',
          },
        ];
        if (state === 'BrokenMenu' || state === 'FixedMenu') {
          nodes.push({
            id: '[data-testid="action-menu"]',
            parentId: '[data-testid="action-bar"]',
            tag: 'div',
            role: 'menu',
            label: 'menu',
            rect: { x: 40, y: 76, w: 200, h: 120 },
            viewportRect: { x: 40, y: 76, w: 200, h: 120 },
            display: 'flex',
            position: 'absolute',
            overflow: 'visible',
            overflowX: 'visible',
            overflowY: 'visible',
            scrollWidth: 200,
            clientWidth: 200,
            scrollHeight: 120,
            clientHeight: 120,
            isLeaf: true,
            isInteractive: false,
            isPopover: true,
            isFloating: true,
            ignored: false,
            peerGroup: null,
            gridRow: null,
            gridCol: null,
            gridRowTrackPx: null,
            textSnippet: 'Rename Archive Delete',
          });
        }
        return { viewportId: `vp-${w}`, viewportWidthPx: w, viewportHeightPx: 900, url: 'http://mock/journey.html', nodes };
      });
    },
    async screenshot(outPath) {
      return outPath;
    },
  };
}

describe('Stateflow CLI (run/graph/validate/replay) & Stdio MCP Server', () => {
  it('CLI validate and graph work on example checkout.ui and journey.ui specs', async () => {
    const out1 = makeBuffer();
    assert.equal(await runStateflowCli(['validate', checkoutSpec, '--json'], { stdout: out1, stderr: makeBuffer() }), 0);
    const val = JSON.parse(out1.text());
    assert.equal(val.valid, true);
    assert.equal(val.app, 'Checkout');
    assert.equal(val.states, 6);

    const outMmd = makeBuffer();
    assert.equal(await runStateflowCli(['graph', checkoutSpec, '--mermaid'], { stdout: outMmd, stderr: makeBuffer() }), 0);
    assert.match(outMmd.text(), /^stateDiagram-v2/m);
    assert.match(outMmd.text(), /Idle --> MenuOpen/);

    const outPlan = makeBuffer();
    assert.equal(await runStateflowCli(['graph', journeySpec, '--plan', '--strategy', 'smart'], { stdout: outPlan, stderr: makeBuffer() }), 0);
    const plan = JSON.parse(outPlan.text());
    assert.equal(plan.strategy, 'smart');
    assert.equal(plan.stats.coveredStates, 3);
  });

  it('CLI run catches POPOVER_CLIP on BrokenMenu (exit 1), passes clean_fix flow (exit 0) + saves & replays SHA-256 recording', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'stateflow-cli-'));
    try {
      // 1. Smart strategy catches BrokenMenu POPOVER_CLIP -> exit 1
      const failOut = makeBuffer();
      let driverOptions;
      const failCode = await runStateflowCli(['run', journeySpec, '--id-attributes', 'id, data-x', '--compact'], {
        stdout: failOut,
        stderr: makeBuffer(),
        createDriver: (cfg) => {
          driverOptions = cfg;
          return makeJourneyMockDriver({ simulateBrokenPopover: true });
        },
      });
      assert.deepEqual(driverOptions.idAttributes, ['id', 'data-x']);
      assert.equal(failCode, 1);
      const compact = JSON.parse(failOut.text());
      assert.equal(compact.ok, false);
      assert.ok(compact.failures.some((f) => f.k === 'POPOVER_CLIP' && f.state === 'BrokenMenu'));

      // 2. Explicit flow `clean_fix` passes -> exit 0 + saves SHA-256 recording
      const recDir = path.join(tmpDir, 'rec');
      const okOut = makeBuffer();
      const okCode = await runStateflowCli(['run', journeySpec, '--strategy', 'explicit', '--flow', 'clean_fix', '--record', recDir, '--json'], {
        stdout: okOut,
        stderr: makeBuffer(),
        createDriver: () => makeJourneyMockDriver({ simulateBrokenPopover: true }),
      });
      assert.equal(okCode, 0);
      const res = JSON.parse(okOut.text());
      assert.equal(res.ok, true);
      assert.ok(res.recording.blobCount >= 2);

      // 3. Offline CLI replay passes with 0 browser!
      const repOut = makeBuffer();
      assert.equal(await runStateflowCli(['replay', recDir, '--compact'], { stdout: repOut, stderr: makeBuffer() }), 0);
      assert.equal(JSON.parse(repOut.text()).ok, true);
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('MCP stdio server handles JSON-RPC 2.0 initialize, tools/list, stateflow_validate & stateflow_graph', async () => {
    const child = spawn(process.execPath, [mcpScript], { stdio: ['pipe', 'pipe', 'pipe'] });
    const rl = readline.createInterface({ input: child.stdout });
    const pending = [];
    rl.on('line', (line) => {
      const next = pending.shift();
      if (next) next(JSON.parse(line));
    });
    const send = (msg) => {
      const p = new Promise((resolve) => pending.push(resolve));
      child.stdin.write(JSON.stringify(msg) + '\n');
      return p;
    };

    try {
      const init = await send({ jsonrpc: '2.0', id: 1, method: 'initialize', params: {} });
      assert.equal(init.result.serverInfo.name, 'stateflow');

      const tools = await send({ jsonrpc: '2.0', id: 2, method: 'tools/list', params: {} });
      assert.deepEqual(
        tools.result.tools.map((t) => t.name),
        ['stateflow_validate', 'stateflow_graph', 'stateflow_run'],
      );

      const val = await send({
        jsonrpc: '2.0',
        id: 3,
        method: 'tools/call',
        params: { name: 'stateflow_validate', arguments: { specPath: checkoutSpec } },
      });
      assert.equal(val.result.isError, false);
      const valJson = JSON.parse(val.result.content[0].text);
      assert.equal(valJson.valid, true);
      assert.equal(valJson.app, 'Checkout');

      const graph = await send({
        jsonrpc: '2.0',
        id: 4,
        method: 'tools/call',
        params: { name: 'stateflow_graph', arguments: { specPath: journeySpec, format: 'mermaid' } },
      });
      assert.equal(graph.result.isError, false);
      assert.match(graph.result.content[0].text, /^stateDiagram-v2/m);
    } finally {
      rl.close();
      child.stdin.end();
      await new Promise((resolve) => child.once('exit', resolve));
    }

    // Also verify stateflow_run tool returns compact JSON via handler with injected driver
    let driverOptions;
    const handler = createStateflowMcpHandler({
      createDriver: (cfg) => {
        driverOptions = cfg;
        return makeJourneyMockDriver({ simulateBrokenPopover: true });
      },
    });
    const runRes = await handler.handleMessage({
      jsonrpc: '2.0',
      id: 5,
      method: 'tools/call',
      params: { name: 'stateflow_run', arguments: { specPath: journeySpec, strategy: 'explicit', flowName: 'clean_fix', idAttributes: ['id'] } },
    });
    assert.equal(runRes.result.isError, false);
    assert.equal(JSON.parse(runRes.result.content[0].text).ok, true);
    assert.deepEqual(driverOptions.idAttributes, ['id']);
  });

  it('executes properly when invoked through a symlinked bin path (npx / node_modules/.bin)', () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'stateflow-bin-'));
    try {
      const linkPath = path.join(tmpDir, 'stateflow');
      fs.symlinkSync(path.resolve(__dirname, '../src/cli.mjs'), linkPath);
      const out = execFileSync(process.execPath, [linkPath, '--help'], { encoding: 'utf8' });
      assert.match(out, /stateflow — Declarative \.ui state-based testing/);
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('exits 2 on unknown flags, strategies and malformed values, and lets --flow imply explicit', async () => {
    const io = () => ({ stdout: makeBuffer(), stderr: makeBuffer(), createDriver: async () => assert.fail('must not start a driver') });
    for (const args of [
      ['run', journeySpec, '--stratgey', 'smart'],
      ['run', journeySpec, '--strategy', 'smrt'],
      ['run', journeySpec, '--fuzz'],
      ['run', journeySpec, '--fuzz', 'lots'],
      ['run', journeySpec, '--fuzz', '5', '--seed', '1.5'],
      ['run', journeySpec, '--flow', 'clean_fix', '--strategy', 'smart'],
      ['validate', journeySpec, '--strict'],
    ]) {
      assert.equal(await runStateflowCli(args, io()), 2, args.join(' '));
    }
    const stdout = makeBuffer();
    assert.equal(await runStateflowCli(['graph', journeySpec, '--plan', '--flow', 'clean_fix'], { stdout, stderr: makeBuffer() }), 0);
    assert.equal(JSON.parse(stdout.text()).runs[0].name, 'flow:clean_fix');
  });
});
