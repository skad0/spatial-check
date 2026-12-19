# spatial-check

**Geometry-first visual verification for any web or desktop UI — ESLint for live rendered layout.**

Instead of slow, brittle pixel diffs (`toHaveScreenshot`) or expensive vision-LLM screenshot loops, `spatial-check` captures a compact **Spatial Snapshot** of live rendered bounding boxes via CDP (~20–40 ms per viewport including 2-frame layout settle) and runs pure geometric invariant checks (`< 100 µs` in Rust / `< 1 ms` in JS) to detect:

- **Horizontal overflow** on Mobile / Tablet / Desktop (`HORIZONTAL_OVERFLOW`)
- **Unintended sibling overlaps** (`UNINTENDED_OVERLAP` / `OVERLAP`)
- **Clipped text, buttons, toolbars & containers** (`CONTAINER_CLIP`)
- **Clipped menus, dropdowns & popovers** (`POPOVER_CLIP`)
- **Crushed CSS Grid tracks** (`GRID_ROW_CRUSH`)
- **Uneven card/list rows** (`PEER_ASYMMETRY`)
- **Collapsed gaps & alignment drift** after an edit (`GAP_COLLAPSE`, `ALIGNMENT_DRIFT`) with an intentional-vs-coincidental alignment filter that avoids cross-section false positives
- **Optional guards:** undersized tap targets (`TARGET_TOO_SMALL`) & leaked internal strings (`FORBIDDEN_TEXT`)

---

## Consumer Interfaces (6 Ways to Use It)

### 1. Playwright Single-State Audit (3 lines)
```ts
import { test, expect } from '@playwright/test';
import { spatialMatchers } from 'spatial-check/playwright';

expect.extend(spatialMatchers);

test('checkout layout is clean across viewports', async ({ page }) => {
  await page.goto('http://localhost:3000/checkout');
  await expect(page).toPassSpatialAudit({ viewports: [1280, 768, 390] });
});
```

### 2. Before / After Regression Diff (Resistant to Copy & Color Changes)
```ts
import { capture, diff } from 'spatial-check/playwright';

const before = await capture(page, { viewports: [1280, 390] });
await page.getByRole('button', { name: 'Expand details' }).click();
const after = await capture(page, { viewports: [1280, 390] });

expect(diff(before, after)).toHaveNoSpatialRegressions();
```

### 3. Stateful Journey Verification (Every UI State Checked)
```ts
import { runJourney } from 'spatial-check/playwright';

const journey = await runJourney(page, {
  viewports: [1280, 390],
  steps: [
    { name: 'idle' },
    { name: 'menu-open', act: () => page.getByTestId('more-btn').click() },
    { name: 'drawer-open', act: () => page.keyboard.press('a') },
  ],
  rules: { forbiddenText: [/\bcomp-[a-z0-9-]+\b/i] },
});
expect(journey.ok).toBe(true);
```

### 4. Zero-Boilerplate CLI & Offline Recordings
```sh
# Audit any live URL across viewports (with optional SPA wait & ignore selectors)
npx spatial-check audit http://localhost:3000 --viewports 1280,768,390 --wait-for "[data-testid=app]"

# Capture SpatialSnapshot[] JSON for later diffing
npx spatial-check capture http://localhost:3000 --viewports 1280,390 --out before.json

# Record a SHA-256 content-addressed snapshot bundle for offline CI replay
npx spatial-check record http://localhost:3000 --out ./spatial-recordings --name checkout

# Diff two captured snapshot JSON files
npx spatial-check diff before.json after.json

# Replay SHA-256 content-addressed recordings offline in CI (<200ms, no browser)
npx spatial-check replay ./spatial-recordings
```

### 5. AI Coding Agent MCP Server (`spatial-check mcp`)
Expose `spatial_audit` and `spatial_diff` over stdio MCP so Claude Code, Codex, or Cursor can verify layout changes in tens of milliseconds (~300–500 tokens of exact selectors + pixel deltas) instead of taking multi-second screenshots.

### 6. Native Rust Crate (`crates/spatial-check`)
```rust
use spatial_check::{audit, diff, AuditOptions, DiffOptions, SpatialSnapshot};

let report = audit(&snapshots, &AuditOptions::default());
let regression = diff(&before, &after, &DiffOptions::default());
```

---

## Repo Layout
- [`INTERFACE.md`](INTERFACE.md) — Canonical `SpatialSnapshot`, `Finding`, `audit`, `diff`, and `record`/`replay` contract
- `crates/spatial-check/` — Pure Rust geometry engine + SHA-256 recordings (zero framework deps)
- `packages/spatial-check/` — Zero-dependency ESM JS/TS library (parity engine + DOM probe + Playwright/CDP adapter + CLI + MCP server)
- `examples/` — Real HTML bug scenes & thin `origami-desktop` adapter
