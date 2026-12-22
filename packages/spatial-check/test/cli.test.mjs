import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';

import { parseFlags, runCli } from '../src/cli.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const srcDir = path.resolve(__dirname, '../src');

function makeBufferStream() {
  let out = '';
  return {
    write(chunk) {
      out += String(chunk);
    },
    text() {
      return out;
    },
  };
}

function makeFakeBrowser({ nodesByWidth, onWaitFor, onGoto } = {}) {
  return async () => ({
    async newPage() {
      let currentUrl = 'about:blank';
      let currentVp = { width: 1280, height: 900 };
      return {
        viewportSize: () => currentVp,
        async setViewportSize(vp) {
          currentVp = vp;
        },
        async goto(url) {
          currentUrl = url;
          if (onGoto) onGoto(url);
        },
        async waitForSelector(sel) {
          if (onWaitFor) onWaitFor(sel);
        },
        async evaluate(fn, arg) {
          if (arg === undefined) return; // settleLayout rAF no-op
          const w = arg.viewportWidthPx;
          const nodes = typeof nodesByWidth === 'function' ? nodesByWidth(w, arg) : [];
          return {
            viewportId: arg.viewportId,
            viewportWidthPx: w,
            viewportHeightPx: arg.viewportHeightPx,
            url: currentUrl,
            nodes,
          };
        },
      };
    },
    async close() {},
  });
}

describe('CLI (cli.mjs) & Packaging Cleanliness', () => {
  it('contains zero hardcoded personal machine paths in packages/spatial-check/src', () => {
    for (const file of fs.readdirSync(srcDir)) {
      if (!file.endsWith('.mjs')) continue;
      const content = fs.readFileSync(path.join(srcDir, file), 'utf8');
      assert.equal(content.includes('/Users/'), false, `Hardcoded /Users/ path found in ${file}`);
    }
  });

  it('parseFlags parses multi-value --ignore and --forbidden plus boolean flags', () => {
    const { positional, flags } = parseFlags([
      'audit',
      'http://localhost:3000',
      '--viewports',
      '1280,390',
      '--wait-for',
      '[data-testid=ready]',
      '--ignore',
      '.ad-banner',
      '--ignore',
      '.cookie',
      '--forbidden',
      'comp-',
      '--forbidden',
      '\\{\\{',
      '--compact',
    ]);
    assert.deepEqual(positional, ['audit', 'http://localhost:3000']);
    assert.equal(flags.viewports, '1280,390');
    assert.equal(flags['wait-for'], '[data-testid=ready]');
    assert.deepEqual(flags.ignore, ['.ad-banner', '.cookie']);
    assert.deepEqual(flags.forbidden, ['comp-', '\\{\\{']);
    assert.equal(flags.compact, true);
  });

  it('audit passes --wait-for, --ignore, respects --fail-on, and formats json/compact/table', async () => {
    const waited = [];
    let receivedIgnore = null;
    let receivedIds = null;
    const launchBrowser = makeFakeBrowser({
      onWaitFor: (sel) => waited.push(sel),
      nodesByWidth: (w, arg) => {
        receivedIgnore = arg.ignoreSelectors;
        receivedIds = arg.idAttributes;
        return w === 390
          ? [{ id: 'wide', parentId: 'root', rect: { x: 10, y: 10, w: 450, h: 40 }, isLeaf: true }]
          : [{ id: 'ok', parentId: 'root', rect: { x: 10, y: 10, w: 200, h: 40 }, isLeaf: true }];
      },
    });

    const out = makeBufferStream();
    const err = makeBufferStream();
    const code = await runCli(
      ['audit', 'http://localhost:3000', '--viewports', '1280,390', '--wait-for', '#app', '--ignore', '.skip', '--id-attributes', 'id,data-x', '--compact'],
      { stdout: out, stderr: err, launchBrowser },
    );
    assert.equal(code, 1);
    assert.deepEqual(waited, ['#app']);
    assert.deepEqual(receivedIgnore, ['.skip']);
    assert.deepEqual(receivedIds, ['id', 'data-x']);
    const compact = JSON.parse(out.text());
    assert.equal(compact.ok, false);
    assert.equal(compact.findings[0].k, 'HORIZONTAL_OVERFLOW');

    // --fail-on POPOVER_CLIP ignores HORIZONTAL_OVERFLOW -> exit 0
    const out2 = makeBufferStream();
    const code2 = await runCli(
      ['audit', 'http://localhost:3000', '--viewports', '390', '--fail-on', 'POPOVER_CLIP', '--json'],
      { stdout: out2, stderr: makeBufferStream(), launchBrowser },
    );
    assert.equal(code2, 0);
    assert.equal(JSON.parse(out2.text()).ok, false);
  });

  it('exits 0 on a warning unless --fail-on names its rule', async () => {
    const launchBrowser = makeFakeBrowser({
      nodesByWidth: () => [{ id: 'title', rect: { x: 0, y: 0, w: 90, h: 80 }, brokenWord: { word: 'Extraordinary', lines: 3 } }],
    });
    const run = (...flags) => runCli(['audit', 'http://x', '--viewports', '390', ...flags], { stdout: makeBufferStream(), stderr: makeBufferStream(), launchBrowser });
    assert.equal(await run(), 0);
    assert.equal(await run('--fail-on', 'BROKEN_WORD'), 1);
  });

  it('capture, record, diff, and replay CLI subcommands work end-to-end', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'spatial-cli-unit-'));
    try {
      const beforePath = path.join(tmpDir, 'before.json');
      const afterPath = path.join(tmpDir, 'after.json');
      const recDir = path.join(tmpDir, 'rec');

      const launchClean = makeFakeBrowser({
        nodesByWidth: () => [{ id: 'cta', parentId: 'root', rect: { x: 10, y: 10, w: 200, h: 40 }, isLeaf: true }],
      });
      const launchBroken = makeFakeBrowser({
        nodesByWidth: () => [{ id: 'cta', parentId: 'root', rect: { x: 10, y: 10, w: 460, h: 40 }, isLeaf: true }],
      });

      // capture before & after
      assert.equal(
        await runCli(['capture', 'http://localhost/a', '--viewports', '390', '--out', beforePath], {
          stdout: makeBufferStream(),
          stderr: makeBufferStream(),
          launchBrowser: launchClean,
        }),
        0,
      );
      assert.equal(
        await runCli(['capture', 'http://localhost/b', '--viewports', '390', '--out', afterPath], {
          stdout: makeBufferStream(),
          stderr: makeBufferStream(),
          launchBrowser: launchBroken,
        }),
        0,
      );

      // diff catches BREAKPOINT_OVERFLOW -> exit 1
      const diffOut = makeBufferStream();
      const diffCode = await runCli(['diff', beforePath, afterPath, '--json'], {
        stdout: diffOut,
        stderr: makeBufferStream(),
      });
      assert.equal(diffCode, 1);
      assert.equal(JSON.parse(diffOut.text()).findings[0].kind, 'BREAKPOINT_OVERFLOW');

      // record -> replay offline -> exit 0
      const recOut = makeBufferStream();
      assert.equal(
        await runCli(['record', 'http://localhost/a', '--out', recDir, '--name', 'checkout', '--viewports', '390', '--json'], {
          stdout: recOut,
          stderr: makeBufferStream(),
          launchBrowser: launchClean,
        }),
        0,
      );
      const saved = JSON.parse(recOut.text());
      assert.equal(saved.blobCount, 1);

      const repOut = makeBufferStream();
      assert.equal(
        await runCli(['replay', recDir, '--compact'], {
          stdout: repOut,
          stderr: makeBufferStream(),
        }),
        0,
      );
      const replayed = JSON.parse(repOut.text());
      assert.equal(replayed.ok, true);
      assert.equal(replayed.name, 'checkout');
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('returns exit code 2 on missing required arguments or unknown command', async () => {
    assert.equal(await runCli(['audit'], { stdout: makeBufferStream(), stderr: makeBufferStream() }), 2);
    assert.equal(await runCli(['capture'], { stdout: makeBufferStream(), stderr: makeBufferStream() }), 2);
    assert.equal(await runCli(['record', 'http://x'], { stdout: makeBufferStream(), stderr: makeBufferStream() }), 2);
    assert.equal(await runCli(['bogus'], { stdout: makeBufferStream(), stderr: makeBufferStream() }), 2);
  });

  it('exits 2 on unknown flags, unknown kinds and malformed values instead of passing the gate', async () => {
    const launchBrowser = async () => assert.fail('must be rejected before launching a browser');
    for (const [args, message] of [
      [['audit', 'http://x', '--fail-on', 'HORIZONTAL_OVERFLOWS'], /--fail-on does not recognize HORIZONTAL_OVERFLOWS.*HORIZONTAL_OVERFLOW/],
      [['audit', 'http://x', '--fail-on'], /--fail-on requires a value/],
      [['audit', 'http://x', '--min-traget', '44'], /unknown flag --min-traget for "audit".*--min-target/],
      [['audit', 'http://x', '--height', 'abc'], /--height requires a positive number/],
      [['audit', 'http://x', '--viewports', '1280,wide'], /--viewports requires comma-separated/],
      [['capture', 'http://x', '--id-attributes', 'id,'], /--id-attributes requires comma-separated attribute names/],
      [['audit', 'http://x', '--json=false'], /--json does not take a value/],
      [['audit', 'http://x', '--html'], /--html requires a file path/],
      [['diff', 'a.json', 'b.json', '--fail-on', 'POPOVER_CLIP'], /--fail-on does not recognize POPOVER_CLIP/],
      [['replay', 'dir', '--fail-on', 'OVERLAP'], /unknown flag --fail-on for "replay"/],
    ]) {
      const stderr = makeBufferStream();
      assert.equal(await runCli(args, { stdout: makeBufferStream(), stderr, launchBrowser }), 2, args.join(' '));
      assert.match(stderr.text(), message);
    }
  });

  it('executes properly when invoked through a symlinked bin path (npx / node_modules/.bin)', () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'spatial-check-bin-'));
    try {
      const linkPath = path.join(tmpDir, 'spatial-check');
      fs.symlinkSync(path.join(srcDir, 'cli.mjs'), linkPath);
      const out = execFileSync(process.execPath, [linkPath, '--help'], { encoding: 'utf8' });
      assert.match(out, /spatial-check — Geometry-first visual verification/);
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});
