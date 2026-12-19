# `@spatial-check/core`

**Fast, deterministic geometry-based layout verification for Web, Electron, mobile, and desktop UIs.**

Instead of brittle pixel diffs (`toHaveScreenshot`), `@spatial-check/core` inspects live rendered bounding boxes and layout styles in **`< 1 ms`** to catch real layout defects across responsive viewports—with zero runtime dependencies and a bundled `wasm32` Rust engine.

## Use Standalone or With Stateflow

- **Use standalone** when you want layout assertions in existing **Playwright** tests, a **CLI** for CI/PR checks, a **stdio MCP server** for AI coding agents, or a pure **JS/WASM geometry engine** for custom/native snapshot trees.
- **Pair with [`@spatial-check/stateflow`](https://www.npmjs.com/package/@spatial-check/stateflow)** (plus a `@spatial-check/driver-*` package) when you want declarative `.ui` state-machine specs that auto-explore multi-state apps across Web, Electron, Android, iOS, and Desktop.

## Install

```sh
# For Playwright matchers, live URL CLI, and MCP server:
npm install -D @spatial-check/core playwright
npx playwright install chromium

# For pure JS/WASM audit(), diff(), and offline replay only (zero deps):
npm install -D @spatial-check/core
```

## What It Detects

- **Single-state `audit(snapshots, opts)` (no baseline needed):**
  - `HORIZONTAL_OVERFLOW` — element extends past viewport width
  - `UNINTENDED_OVERLAP` — overlapping sibling leaves or sibling containers (ignores floating overlays & inline wrappers)
  - `CONTAINER_CLIP` — `overflow: hidden/clip` truncating text or direct children
  - `POPOVER_CLIP` — open menu/dialog/tooltip clipped by viewport or `overflow: hidden` ancestor
  - `GRID_ROW_CRUSH` — CSS Grid item exceeding a fixed pixel row track (exempts scrollable cells)
  - `PEER_ASYMMETRY` — cards/items in the same `peerGroup` horizontal row diverging in height
  - `TARGET_TOO_SMALL` *(opt-in: `minTargetPx`)* — interactive hit target smaller than threshold (e.g. `24px`)
  - `FORBIDDEN_TEXT` *(opt-in: `forbiddenText`)* — visible text matching regex (e.g. leaked `{{tokens}}` or raw IDs)
- **Before/after `diff(before, after, opts)`:**
  - `OVERLAP`, `GAP_COLLAPSE`, `ALIGNMENT_DRIFT` *(filtered for intentional vs. coincidental alignment)*, `CONTAINER_CLIP`, `GRID_ROW_CRUSH`, `PEER_ASYMMETRY`, `BREAKPOINT_OVERFLOW`

## Usage

### 1. Playwright Matchers & Journeys
```ts
import { test, expect } from '@playwright/test';
import { spatialMatchers, capture, diff, runJourney } from '@spatial-check/core/playwright';

expect.extend(spatialMatchers);

test('page passes layout audit at desktop, tablet & mobile', async ({ page }) => {
  await page.goto('http://localhost:3000');
  await expect(page).toPassSpatialAudit({
    viewports: [1280, 768, 390],
    minTargetPx: 24,
    forbiddenText: [/\{\{[^}]+\}\}/],
  });
});

test('interactive transition causes no layout regressions', async ({ page }) => {
  await page.goto('http://localhost:3000');
  const before = await capture(page, { viewports: [1280, 390] });
  await page.getByRole('button', { name: 'Filters' }).click();
  const after = await capture(page, { viewports: [1280, 390] });
  expect(diff(before, after)).toHaveNoSpatialRegressions();
});
```

### 2. CLI (Zero Test Code) & CI Reporters
```sh
npx spatial-check audit http://localhost:3000 --viewports 1280,768,390 --min-target 24 --compact --html report.html --junit junit.xml --sarif results.sarif
npx spatial-check capture http://localhost:3000 --out before.json
npx spatial-check diff before.json after.json --compact --html diff.html --junit diff.xml --sarif diff.sarif
npx spatial-check record http://localhost:3000 --out ./rec    # saves SHA-256 content-addressed bundle
npx spatial-check replay ./rec --html replay.html --junit replay.xml --sarif replay.sarif
```

Upload SARIF 2.1.0 annotations to GitHub Code Scanning:
```yaml
- run: npx spatial-check replay ./rec --sarif results.sarif
- uses: github/codeql-action/upload-sarif@v3
  if: always()
  with:
    sarif_file: results.sarif
```

![spatial-check HTML visual report showing SVG wireframe and horizontal overflow overlay](https://raw.githubusercontent.com/skad0/spatial-check/main/docs/images/spatial-check-html-report.png)

### 3. Pure JS, Bundled Rust→WASM, & Offline Recordings
```js
import { audit, diff, saveRecording, replayRecording, formatCompactForAgent } from '@spatial-check/core';
import { loadWasmEngine } from '@spatial-check/core/wasm';

// Pure JS engine (synchronous, zero deps)
const jsReport = audit(snapshots, { minTargetPx: 24 });

// Bundled Rust->WASM engine (same rules, automatic JS fallback)
const wasm = await loadWasmEngine();
const wasmReport = wasm.audit(snapshots);

// Content-addressed SHA-256 recordings for offline CI
saveRecording('./rec', { name: 'checkout', snapshots });
const replay = replayRecording('./rec');
```

### 4. Stdio MCP Server (Claude Code / Cursor / Codex / Antigravity)
Exposes `spatial_audit` and `spatial_diff`:
```json
{
  "mcpServers": {
    "spatial-check": {
      "command": "npx",
      "args": ["-y", "@spatial-check/core", "mcp"]
    }
  }
}
```

## Subpath Exports

| Import | Contents |
|---|---|
| `@spatial-check/core` | `audit`, `diff`, `saveRecording`, `replayRecording`, `formatReport`, `formatCompactForAgent`, `formatHtmlReport`, `formatJunitXml`, `formatSarif`, `captureDomSnapshot`, `loadWasmEngine` |
| `@spatial-check/core/playwright` | `capture`, `auditPage`, `runJourney`, `spatialMatchers`, `launchChromium`, `loadPlaywright` |
| `@spatial-check/core/wasm` | `loadWasmEngine` (loads bundled `spatial_check.wasm` with JS fallback) |
| `@spatial-check/core/probe` | `captureDomSnapshot` (standalone Shadow-DOM & same-origin iframe DOM probe) |
| `@spatial-check/core/mcp` | `createMcpHandler`, `startMcpServer`, `MCP_TOOLS` |

## Related Packages
- [`@spatial-check/stateflow`](https://www.npmjs.com/package/@spatial-check/stateflow) — Declarative `.ui` state-machine testing layered on `@spatial-check/core`
- [`@spatial-check/driver-web`](https://www.npmjs.com/package/@spatial-check/driver-web), [`driver-android`](https://www.npmjs.com/package/@spatial-check/driver-android), [`driver-ios`](https://www.npmjs.com/package/@spatial-check/driver-ios), [`driver-desktop`](https://www.npmjs.com/package/@spatial-check/driver-desktop) — Platform drivers & tree mappers

Docs & schema reference: [github.com/skad0/spatial-check](https://github.com/skad0/spatial-check#readme).
