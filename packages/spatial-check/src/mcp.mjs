#!/usr/bin/env node
// Zero-dependency stdio JSON-RPC 2.0 MCP server for spatial-check.
// Exposes two focused tools: spatial_audit and spatial_diff.

import readline from 'node:readline';
import { diff } from './diff.mjs';
import { formatCompactForAgent } from './format.mjs';
import { isDirectEntry, readPackageVersion } from './internal.mjs';
import { auditPage, capture, launchChromium } from './playwright.mjs';

const PKG_VERSION = readPackageVersion(import.meta.url);
const SERVER_INFO = { name: 'spatial-check', version: PKG_VERSION };
const PROTOCOL_VERSION = '2024-11-05';

export const MCP_TOOLS = [
  {
    name: 'spatial_audit',
    description:
      'Audit a live URL across one or more viewports by measuring its layout, and return compact JSON findings. Detects horizontal overflow, sibling overlaps, container/popover clips, grid row crush, peer asymmetry, and optional target-size/forbidden-text rules.',
    inputSchema: {
      type: 'object',
      properties: {
        url: { type: 'string', description: 'URL to open and audit (http:// or https://)' },
        viewports: {
          type: 'array',
          items: { type: 'number' },
          description: 'Viewport widths in CSS pixels (default: [1280, 390])',
        },
        height: { type: 'number', description: 'Viewport height in CSS pixels (default: 900)' },
        minTargetPx: { type: 'number', description: 'Optional minimum interactive tap target size in px (e.g. 24)' },
        forbiddenText: {
          type: 'array',
          items: { type: 'string' },
          description: 'Optional regex patterns forbidden in visible text snippets',
        },
        idAttributes: { type: 'array', items: { type: 'string' }, description: 'Attributes that name an element in findings, most preferred first (default: ["data-testid", "id"])' },
      },
      required: ['url'],
    },
  },
  {
    name: 'spatial_diff',
    description:
      'Detect visual layout regressions between two states (either pre-captured beforeSnapshots/afterSnapshots or by running beforeAction/afterAction selectors on a live URL). Uses the intentional-vs-coincidental alignment filter.',
    inputSchema: {
      type: 'object',
      properties: {
        beforeSnapshots: { type: 'array', description: 'SpatialSnapshot[] captured before a change' },
        afterSnapshots: { type: 'array', description: 'SpatialSnapshot[] captured after a change' },
        url: { type: 'string', description: 'Live URL to navigate to if snapshots are not supplied' },
        viewports: {
          type: 'array',
          items: { type: 'number' },
          description: 'Viewport widths when capturing live URL (default: [1280, 390])',
        },
        beforeAction: { type: 'string', description: 'Optional CSS selector to click before capturing the before state' },
        afterAction: { type: 'string', description: 'Optional CSS selector to click before capturing the after state' },
        idAttributes: { type: 'array', items: { type: 'string' }, description: 'Attributes that name an element in findings, most preferred first (default: ["data-testid", "id"])' },
      },
    },
  },
];

async function navigatePage(page, url) {
  await page.goto(url, { waitUntil: 'load', timeout: 15000 });
}

export function createMcpHandler() {
  let browser = null;
  let page = null;

  async function ensurePage() {
    if (page && !page.isClosed()) return page;
    if (!browser || !browser.isConnected()) {
      browser = await launchChromium();
    }
    page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
    return page;
  }

  async function close() {
    if (page && !page.isClosed()) {
      await page.close().catch(() => {});
    }
    page = null;
    if (browser) {
      await browser.close().catch(() => {});
    }
    browser = null;
  }

  async function callTool(name, args = {}) {
    if (name === 'spatial_audit') {
      if (!args || typeof args.url !== 'string' || !args.url) {
        return {
          content: [{ type: 'text', text: JSON.stringify({ ok: false, error: 'url is required' }) }],
          isError: true,
        };
      }
      const p = await ensurePage();
      await navigatePage(p, args.url);
      const report = await auditPage(p, {
        viewports: Array.isArray(args.viewports) && args.viewports.length > 0 ? args.viewports : [1280, 390],
        height: typeof args.height === 'number' ? args.height : 900,
        ...(typeof args.minTargetPx === 'number' ? { minTargetPx: args.minTargetPx } : {}),
        ...(Array.isArray(args.idAttributes) ? { idAttributes: args.idAttributes } : {}),
        ...(Array.isArray(args.forbiddenText) ? { forbiddenText: args.forbiddenText } : {}),
      });
      return {
        content: [{ type: 'text', text: formatCompactForAgent(report) }],
        isError: false,
      };
    }

    if (name === 'spatial_diff') {
      let beforeSnaps = args?.beforeSnapshots;
      let afterSnaps = args?.afterSnapshots;

      if (!beforeSnaps || !afterSnaps) {
        if (!args || typeof args.url !== 'string' || !args.url) {
          return {
            content: [
              {
                type: 'text',
                text: JSON.stringify({
                  ok: false,
                  error: 'Provide either (beforeSnapshots & afterSnapshots) or url',
                }),
              },
            ],
            isError: true,
          };
        }
        const p = await ensurePage();
        await navigatePage(p, args.url);
        const capOpts = {
          viewports: Array.isArray(args.viewports) && args.viewports.length > 0 ? args.viewports : [1280, 390],
          ...(Array.isArray(args.idAttributes) ? { idAttributes: args.idAttributes } : {}),
        };
        if (typeof args.beforeAction === 'string' && args.beforeAction) {
          await p.locator(args.beforeAction).click();
        }
        beforeSnaps = await capture(p, capOpts);
        if (typeof args.afterAction === 'string' && args.afterAction) {
          await p.locator(args.afterAction).click();
        }
        afterSnaps = await capture(p, capOpts);
      }

      const report = diff(beforeSnaps, afterSnaps);
      return {
        content: [{ type: 'text', text: formatCompactForAgent(report) }],
        isError: false,
      };
    }

    return {
      content: [{ type: 'text', text: JSON.stringify({ ok: false, error: `Unknown tool: ${name}` }) }],
      isError: true,
    };
  }

  async function handleMessage(msg) {
    if (!msg || typeof msg !== 'object') {
      return { jsonrpc: '2.0', id: null, error: { code: -32600, message: 'Invalid Request' } };
    }
    const { id, method, params } = msg;
    const isNotification = id === undefined;

    try {
      if (method === 'initialize') {
        return {
          jsonrpc: '2.0',
          id,
          result: {
            protocolVersion: PROTOCOL_VERSION,
            capabilities: { tools: {} },
            serverInfo: SERVER_INFO,
          },
        };
      }
      if (method === 'notifications/initialized' || method === 'notifications/cancelled') {
        return null;
      }
      if (method === 'ping') {
        return { jsonrpc: '2.0', id, result: {} };
      }
      if (method === 'tools/list') {
        return { jsonrpc: '2.0', id, result: { tools: MCP_TOOLS } };
      }
      if (method === 'tools/call') {
        const result = await callTool(params?.name, params?.arguments);
        return { jsonrpc: '2.0', id, result };
      }
      if (isNotification) return null;
      return {
        jsonrpc: '2.0',
        id,
        error: { code: -32601, message: `Method not found: ${method}` },
      };
    } catch (err) {
      if (isNotification) return null;
      return {
        jsonrpc: '2.0',
        id,
        error: { code: -32603, message: err instanceof Error ? err.message : String(err) },
      };
    }
  }

  return { handleMessage, close };
}

export function startMcpServer(input = process.stdin, output = process.stdout) {
  const handler = createMcpHandler();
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
        output.write(
          JSON.stringify({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } }) + '\n',
        );
        return;
      }
      const res = await handler.handleMessage(msg);
      if (res) {
        output.write(JSON.stringify(res) + '\n');
      }
    });
  });

  const shutdown = () => {
    chain = chain.finally(() => handler.close());
  };
  rl.on('close', shutdown);
  process.once('SIGINT', shutdown);
  process.once('SIGTERM', shutdown);

  return { handler, rl, shutdown };
}

if (isDirectEntry(import.meta.url)) {
  startMcpServer();
}
