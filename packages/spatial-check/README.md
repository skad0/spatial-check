# `@spatial-check/core`

Geometry-first visual layout verification engine (JS/TS + bundled `wasm32` Rust core), Shadow-DOM/iframe DOM probe, Playwright/CDP adapter, SHA-256 offline recordings, CLI, and stdio MCP server.

## Install

```sh
npm install -D @spatial-check/core playwright
```

*(Playwright is an optional peer dependency — only needed for browser capture, Playwright matchers, and live URL CLI/MCP commands.)*

## Usage

### Playwright Matchers
```ts
import { test, expect } from '@playwright/test';
import { spatialMatchers } from '@spatial-check/core/playwright';

expect.extend(spatialMatchers);

test('page passes geometry audit across viewports', async ({ page }) => {
  await page.goto('http://localhost:3000');
  await expect(page).toPassSpatialAudit({ viewports: [1280, 768, 390] });
});
```

### Pure JS & Bundled Rust→WASM Engine
```js
import { audit, diff, saveRecording, replayRecording } from '@spatial-check/core';
import { loadWasmEngine } from '@spatial-check/core/wasm';

const engine = await loadWasmEngine(); // loads bundled spatial_check.wasm, falls back to JS
const report = engine.audit(snapshots, { minTargetPx: 24 });
```

### CLI & MCP
```sh
npx spatial-check audit http://localhost:3000 --viewports 1280,768,390 --compact
npx spatial-check capture http://localhost:3000 --out before.json
npx spatial-check diff before.json after.json
npx spatial-check record http://localhost:3000 --out ./rec
npx spatial-check replay ./rec
npx spatial-check mcp
```

Full documentation: [github.com/skad0/spatial-check](https://github.com/skad0/spatial-check#readme).
