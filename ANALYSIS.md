# `spatial-check` — Plain-English Project Analysis & Code Reality Check

> **Note on `/plain-explain`:** No local `plain-explain` skill file was found on this machine, so this document is written in clear, jargon-free plain English with concrete examples, visual diagrams, and direct file/line citations to the actual codebase.

---

## 1. TL;DR — What Is `spatial-check`?

Think of `spatial-check` as **ESLint for live webpage geometry** — a fast, math-only "layout spellchecker."

Normally, teams catch visual bugs in one of two painful ways:
1. **Pixel screenshots (`toHaveScreenshot`)**: Slow and fragile. Changing one word of copy, switching a button color, or rendering on Linux vs. macOS breaks the test.
2. **Vision AI / manual eyeballs**: Slow, expensive, and non-deterministic.

`spatial-check` takes a third route: **ignore colors, fonts, and pixels — just measure the boxes.**

It asks the live browser for the exact `(x, y, width, height)` rectangle and basic CSS overflow/grid metadata of every visible element on the page, saves that lightweight list as a JSON **Spatial Snapshot**, and then runs pure geometry math to catch broken layouts:
- Did something stick out past the edge of a phone screen?
- Are two sibling labels crashing into each other?
- Did an `overflow: hidden` card chop off an open dropdown menu or toolbar button?
- Did a multi-line heading outgrow a fixed-height CSS Grid row?
- Are cards in the same row suddenly lopsided?
- After a UI change, did spacing collapse or did neighboring elements lose alignment?

### How the Pieces Connect

```mermaid
flowchart LR
  subgraph Runtime["1. Live UI or Adapter"]
    PW["Playwright / Chromium<br/>(playwright.mjs)"]
    Probe["In-page DOM Probe<br/>(probe.mjs, 185 LOC)"]
    Origami["Custom Tree Adapter<br/>(examples/origami-adapter.mjs)"]
    PW --> Probe
  end

  Snap["SpatialSnapshot[] JSON<br/>(boxes + overflow + grid info)"]
  Probe --> Snap
  Origami --> Snap

  subgraph Engines["2. Pure Geometry Engines (Independent!)"]
    JS["JS Engine<br/>(audit.mjs / diff.mjs / recordings.mjs)"]
    RS["Rust Crate + Binary<br/>(crates/spatial-check)"]
  end

  Snap --> JS
  Snap --> RS

  subgraph Consumers["3. Consumer Interfaces (All use JS Engine)"]
    Matchers["Playwright Matchers &amp;<br/>runJourney()"]
    CLI["CLI (cli.mjs)<br/>audit | diff | replay | mcp"]
    MCP["Stdio MCP Server (mcp.mjs)<br/>spatial_audit | spatial_diff"]
  end

  JS --> Matchers
  JS --> CLI
  JS --> MCP
```

> **Key architectural surprise:** Even though the repo ships both a Rust crate and a JS package, **the JS package never calls Rust.** The Playwright adapter, CLI, and MCP server all run the pure-JavaScript engine. The Rust crate (`crates/spatial-check`) and its stdin/stdout binary (`spatial-check-core`) are completely separate.

---

## 2. How It Works Under the Hood (In Plain English)

### Step A: Capturing a Snapshot (`probe.mjs` + `playwright.mjs`)
When you point `spatial-check` at a Playwright `page`:
1. It opens a Chrome DevTools Protocol (CDP) session and resizes the viewport to each width you requested (e.g., `1280`, `768`, `390`) using `Emulation.setDeviceMetricsOverride` (falling back to `page.setViewportSize` on non-Chromium browsers, then restoring the original size in `finally`).
2. After waiting two animation frames for layout to settle, it runs `captureDomSnapshot()` ([probe.mjs](file:///Users/admin/w/spatial-check/packages/spatial-check/src/probe.mjs#L4-L185)) directly inside the browser.
3. The probe walks visible DOM elements under `document.body` (skipping `<script>`, `<style>`, `display: none`, `visibility: hidden`, `opacity: 0`, and zero-sized non-interactive elements) and records:
   - **Identity:** prefers `data-testid`, then `#id`, then a structural CSS path (`div > p:nth-of-type(2)`).
   - **Geometry:** document-relative `rect` and viewport-relative `viewportRect`, plus `scrollWidth/clientWidth` and `scrollHeight/clientHeight`.
   - **Roles & flags:** `isLeaf`, `isInteractive` (buttons/links/inputs/tabs), `isPopover` (`role="menu|listbox|dialog|tooltip"`, `[data-spatial-popover]`, or `[popover]:popover-open`), `isFloating` (`fixed`, `absolute`, or popover), `ignored` (`data-spatial-ignore` or `ignoreSelectors`).
   - **Grouping:** `peerGroup` (explicit `data-spatial-peer-group` or auto-detected sibling cards/list items inside a flex-row or grid container) and CSS Grid coordinates (`gridRow`, `gridCol`, `gridRowTrackPx`).
   - **Text:** first 80 characters of text (`textSnippet`).

### Step B: Single-State `audit()` — Zero Baseline Needed
You don't need a "golden reference" to run `audit()`. It checks 6 geometric rules by default plus 2 opt-in rules:

| Rule | What It Catches (Plain English) | On by Default? |
|---|---|---|
| `HORIZONTAL_OVERFLOW` | An element sticks out past the left or right edge of the viewport (e.g. a 520px button on a 390px phone). | Yes |
| `UNINTENDED_OVERLAP` | Two non-floating leaf siblings under the same parent overlap on both X and Y by more than `2px`. | Yes |
| `CONTAINER_CLIP` | A container with `overflow: hidden` or `clip` has content bigger than its box (`scroll > client`) or a direct child poking outside its edges. | Yes |
| `POPOVER_CLIP` | An open menu, dropdown, dialog, or tooltip is cut off by the browser window edge or by an ancestor with `overflow: hidden/clip`. | Yes |
| `GRID_ROW_CRUSH` | A CSS Grid item is taller than its row track height (e.g. a 3-line heading squeezed into a `48px` row). | Yes |
| `PEER_ASYMMETRY` | Sibling cards/items in the same `peerGroup` sitting in the same horizontal row have noticeably mismatched heights. | Yes |
| `TARGET_TOO_SMALL` | A clickable button/link/input is smaller than `minTargetPx` (e.g. `24px`) — accessibility/tap-target check. | Opt-in (`minTargetPx`) |
| `FORBIDDEN_TEXT` | Visible text matches a forbidden pattern (e.g. leaked internal IDs like `comp-hero-99` or raw `{{template}}` tokens). | Opt-in (`forbiddenText`) |

### Step C: Before/After `diff()` — Catching Only *New* Regressions
When you compare a `before` snapshot against an `after` snapshot, `diff()` tries to avoid noisy false alarms by only reporting **new** regressions:
- `OVERLAP`, `CONTAINER_CLIP`, `GRID_ROW_CRUSH`, `PEER_ASYMMETRY`, `BREAKPOINT_OVERFLOW` (newly introduced layout defects).
- `GAP_COLLAPSE`: Two neighboring siblings that had a real gap (`>= 8px`) suddenly get squished together (below `minGapPx` or shrunk by `>= 50%`).
- `ALIGNMENT_DRIFT`: Two nearby siblings that shared a clean edge before (within `2px`) drifted apart by more than `3px`.

**The clever idea here — "Intentional vs. Coincidental Alignment Filter":**
Suppose your header logo happens to start at `x = 48px`, and your footer copyright text 700px further down *also* starts at `x = 48px`. If you indent the header to `x = 84px`, a naive geometry differ screams "Header logo and footer text lost alignment!" `spatial-check` prevents this by only comparing elements that:
1. Share the **same layout parent** (`parentId`),
2. Are **physically close** (`<= 64px` apart for alignment, `<= 96px` for gaps), and
3. Share **perpendicular overlap** (`>= 25%` — i.e., actually stacked above/below or side-by-side).

### Step D: Offline Recordings (`saveRecording` / `replayRecording`)
You can save snapshots (or multi-step user journeys) to a folder of SHA-256 content-addressed JSON blobs (`blobs/...`) plus a `journey.json` manifest. Later in CI, `replay` verifies every SHA-256 hash (rejecting tampered files, path traversal like `../../etc/passwd`, and symlinks) and re-runs the pure geometry engine **with no browser at all**.

---

## 3. How It Can Be Used Today

`spatial-check` is a local workspace monorepo (not yet published to npm or crates.io). Here are the **5 practical ways** to use it right now:

### 1. Inside Playwright E2E Tests (Best Fit Today)
Link or install `packages/spatial-check` locally alongside `@playwright/test`, then use:
- **Single-state audit matcher:** `expect.extend(spatialMatchers)` → `await expect(page).toPassSpatialAudit({ viewports: [1280, 768, 390] })`
- **Before/after edit diff:** `capture(page)` → perform action → `capture(page)` → `expect(diff(before, after)).toHaveNoSpatialRegressions()`
- **Multi-step interactive journey:** `runJourney(page, { viewports, steps: [{ name: 'idle' }, { name: 'menu-open', act: ... }] })` → `expect(journey).toPassAllSteps()`

### 2. Standalone CLI (`packages/spatial-check/src/cli.mjs`)
Run directly with Node `>= 20` (requires Playwright to be resolvable for `audit` and `mcp`):
```sh
# Audit a live URL (exits 0 on pass, 1 on findings, 2 on error)
node packages/spatial-check/src/cli.mjs audit http://localhost:3000 --viewports 1280,768,390 --compact

# Diff two pre-captured SpatialSnapshot JSON files
node packages/spatial-check/src/cli.mjs diff before.json after.json --json

# Replay an offline recording directory (no browser required)
node packages/spatial-check/src/cli.mjs replay ./my-recording
```
*(Caveat: There is no CLI `capture` or `record` command yet — see Claims vs. Reality below.)*

### 3. MCP Server for AI Coding Agents (`spatial-check mcp`)
Point Claude Code, Codex, or Cursor at `node /path/to/packages/spatial-check/src/mcp.mjs` over stdio JSON-RPC 2.0. It exposes two tools:
- `spatial_audit` (`url`, `viewports?`, `height?`, `minTargetPx?`, `forbiddenText?`)
- `spatial_diff` (`beforeSnapshots` + `afterSnapshots`, OR `url` + `beforeAction?` + `afterAction?`)

It keeps a single headless Chromium browser/page warm across calls and returns an ultra-compact JSON summary (`formatCompactForAgent`, capped at 12 findings) that uses only ~300–500 tokens instead of sending multi-megabyte screenshots to a vision model.

### 4. Non-Browser / Custom Layout Engine Integration (Pure JS or Rust)
Because the geometry engine only takes `SpatialSnapshot[]` JSON, you can feed it bounding boxes from **any** UI framework (Electron/Tauri WebView, native canvas editor, SwiftUI/Compose layout dump, Figma-style tree). See [examples/origami-adapter.mjs](file:///Users/admin/w/spatial-check/examples/origami-adapter.mjs#L9-L67) for a 67-line example adapting an external desktop layout graph (`origami-desktop`) into `SpatialSnapshot[]`.

### 5. Native Rust Library or Stdin/Stdout Core Binary
Add `crates/spatial-check` as a path dependency in Rust (`spatial_check::{audit, diff, save_recording, replay_recording}`), or pipe JSON into `spatial-check-core <audit|diff|replay <dir>>`.

### When It Helps vs. When It Won't
- **Great for:** Responsive overflow regressions, clipped toolbars/popovers, broken CSS grids, overlapping text/labels, uneven card rows, leaked template/ID strings, fast agent self-verification loops, and CI checks that shouldn't break on copy/theme changes.
- **Not a replacement for:** Aesthetic judgment, contrast/color bugs, broken images/icons, font rendering issues, z-index visual occlusion across unrelated sections, or animations.

---

## 4. Claims vs. Reality in the Code

### Quick Scorecard

| Claim (in `README.md` / `INTERFACE.md`) | Verdict | What the Code Actually Does |
|---|---|---|
| Pure geometry engine with zero JS runtime deps | **True** | Zero `dependencies` in [package.json](file:///Users/admin/w/spatial-check/packages/spatial-check/package.json#L1-L52); Rust only uses `serde`, `serde_json`, `regex`, `sha2`. |
| Compact agent-friendly output (~300–500 tokens) | **True** | [formatCompactForAgent](file:///Users/admin/w/spatial-check/packages/spatial-check/src/format.mjs#L46-L66) emits terse minified JSON capped at 12 findings (<400 chars for 1 finding). |
| Pure engine `< 100 µs` Rust / `< 1 ms` JS | **Mostly True** | Unit tests execute in `0.12–0.72 ms` in JS; however, JS sibling loops are $O(N^2)$ per parent while Rust uses sweep-line $O(N \log N)$. |
| Intentional vs. Coincidental Alignment Filter | **True** | Works cleanly in both engines; prevents cross-section false positives (verified by tests and `coincidental-align.html`). |
| "Exact contract shared 1:1 between Rust & JS" | **False** | **Major drift:** incompatible recording formats, different default thresholds, different option names, different metrics schemas, and several behavioral mismatches. |
| "`~1.5 ms` per viewport via CDP" / "`~15 ms` MCP" | **Exaggerated** | [capture()](file:///Users/admin/w/spatial-check/packages/spatial-check/src/playwright.mjs#L33-L75) waits **2 `requestAnimationFrame`s per viewport** (~33ms/viewport at 60Hz), and MCP also runs `page.goto()` + cold browser launch. |
| "Zero-boilerplate CLI (`npx spatial-check ...`)" | **Partially True** | Not published to npm; CLI has no `capture` or `record` command to create the JSON/recordings that `diff` and `replay` consume. |
| Works out of the box with `npm test` | **False** | No Playwright in `devDependencies`; hardcoded `/Users/antonkr/...` fallback path breaks `browser.test.mjs` on other machines; `parity.test.mjs` isn't in `npm test`. |

---

### Deep Dive 1: Rust vs. JS Are NOT 1:1 Parity Engines

[INTERFACE.md](file:///Users/admin/w/spatial-check/INTERFACE.md#L3) promises *"the exact, language-neutral data shapes and behavioral guarantees shared between the Rust crate and the JS/TS package,"* and [audit.mjs](file:///Users/admin/w/spatial-check/packages/spatial-check/src/audit.mjs#L2) claims *"Matches INTERFACE.md 1:1 with crates/spatial-check."*

In reality, the two engines were written independently and diverge in **7 concrete ways** (the parity suite in [parity.test.mjs](file:///Users/admin/w/spatial-check/packages/spatial-check/test/parity.test.mjs#L22-L26) only checks 2 happy-path fixtures and strips out metrics, severities, and option handling):

#### A. Recordings Are Completely Incompatible Between Rust and JS
A recording saved by JS **cannot** be replayed by Rust, and vice versa:
- **Blob filenames:** Rust writes `blobs/<sha256>` ([recordings.rs](file:///Users/admin/w/spatial-check/crates/spatial-check/src/recordings.rs#L393)); JS writes `blobs/<sha256>.json` ([recordings.mjs](file:///Users/admin/w/spatial-check/packages/spatial-check/src/recordings.mjs#L79)).
- **Manifest schema (`journey.json`):**
  - Rust: `{ version, id, auditOptions, steps: [{ name, snapshotBlobs, expectedFindings }] }` ([recordings.rs](file:///Users/admin/w/spatial-check/crates/spatial-check/src/recordings.rs#L97-L115)).
  - JS: `{ schemaVersion, name, createdAt, rules, steps: [{ name, snapshotHashes, diffFromPrev }] }` ([recordings.mjs](file:///Users/admin/w/spatial-check/packages/spatial-check/src/recordings.mjs#L86-L100)).
- **Replay meaning differs completely:** Rust checks whether actual findings match saved `expectedFindings` (and never runs `diff()`), whereas JS asserts `ok === true` (zero findings) and runs `diff()` when `diffFromPrev: true`.
- **Write safety:** Rust does atomic temp-file + `fsync` + `rename` ([recordings.rs](file:///Users/admin/w/spatial-check/crates/spatial-check/src/recordings.rs#L422-L470)); JS uses plain `fs.writeFileSync` ([recordings.mjs](file:///Users/admin/w/spatial-check/packages/spatial-check/src/recordings.mjs#L81)).

#### B. Different Default Thresholds
| Threshold | Rust Default ([model.rs](file:///Users/admin/w/spatial-check/crates/spatial-check/src/model.rs#L321-L411)) | JS Default ([audit.mjs](file:///Users/admin/w/spatial-check/packages/spatial-check/src/audit.mjs#L4-L14), [diff.mjs](file:///Users/admin/w/spatial-check/packages/spatial-check/src/diff.mjs#L16-L31)) |
|---|---|---|
| `clipTolPx` | `3.0` | `2` |
| `peerAsymmetryPx` | `4.0` | `8` |
| `minGapPx` (`diff`) | `4.0` | `2` |

The exact same snapshot will pass in one engine and fail in the other near these boundaries.

#### C. Different Option Names & Missing Controls
- **Ignoring nodes:** Rust uses `ignoreSelectors` (exact or substring match on `node.id`, [model.rs](file:///Users/admin/w/spatial-check/crates/spatial-check/src/model.rs#L218-L223)); JS `audit()`/`diff()` use `ignoreIds` (exact set match, [audit.mjs](file:///Users/admin/w/spatial-check/packages/spatial-check/src/audit.mjs#L409)), while JS `capture()` uses `ignoreSelectors` as real CSS selectors ([probe.mjs](file:///Users/admin/w/spatial-check/packages/spatial-check/src/probe.mjs#L33)).
- **Rule filtering:** JS supports `options.rules` (enable/disable individual rules); Rust has no `rules` option at all.
- **`DiffOptions` field names:** Almost every key differs (`maxGapProximityPx` vs `proximityMaxPx`, `minPerpOverlapRatio` vs `perpOverlapMin`, `alignBeforeTolerancePx` vs `alignBeforeTolPx`, `alignMaxDistancePx` vs `alignMaxDistPx`, `minGapBeforePx` vs `gapMinBeforePx`, `overflowTolPx` vs `tolerancePx`).
- **Severity typo:** Rust serializes `Severity::Warn` as `"warn"` ([model.rs](file:///Users/admin/w/spatial-check/crates/spatial-check/src/model.rs#L281-L285)), while TypeScript declares `'error' | 'warning'` ([index.d.ts](file:///Users/admin/w/spatial-check/packages/spatial-check/types/index.d.ts#L70)). In practice, neither engine ever emits a warning — every finding is hardcoded to `Error`/`'error'`.

#### D. Behavioral Differences Inside the Rules
1. **`HORIZONTAL_OVERFLOW` inside scroll containers:** JS skips elements inside an `overflow-x: auto|scroll|hidden|clip` ancestor ([audit.mjs](file:///Users/admin/w/spatial-check/packages/spatial-check/src/audit.mjs#L144-L156)) so horizontal carousels don't false-positive. Rust does **not** check ancestors ([audit.rs](file:///Users/admin/w/spatial-check/crates/spatial-check/src/audit.rs#L105-L151)), so scrolled carousel items trigger false positives in Rust.
2. **`GRID_ROW_CRUSH` on scrollable cells:** Rust exempts `overflow-y: auto|scroll` cells from using `scrollHeight` ([model.rs](file:///Users/admin/w/spatial-check/crates/spatial-check/src/model.rs#L515-L520)). JS always uses `Math.max(rect.h, scrollHeight)` ([audit.mjs](file:///Users/admin/w/spatial-check/packages/spatial-check/src/audit.mjs#L320)), causing false positives on intentionally scrollable grid panes.
3. **`POPOVER_CLIP` + `CONTAINER_CLIP` noise:** JS suppresses duplicate `CONTAINER_CLIP` findings on ancestors that only clipped a popover ([audit.mjs](file:///Users/admin/w/spatial-check/packages/spatial-check/src/audit.mjs#L289)). Rust emits both `POPOVER_CLIP` and `CONTAINER_CLIP`. Also, Rust skips `is_floating` children in `CONTAINER_CLIP` ([audit.rs](file:///Users/admin/w/spatial-check/crates/spatial-check/src/audit.rs#L245)), while JS only skips `isPopover` ([audit.mjs](file:///Users/admin/w/spatial-check/packages/spatial-check/src/audit.mjs#L270)).
4. **`PEER_ASYMMETRY` grouping & bands:** JS scopes peer groups to `${parentId}::${peerGroup}` and clusters rows by vertical overlap (`overlapY > 0`) ([audit.mjs](file:///Users/admin/w/spatial-check/packages/spatial-check/src/audit.mjs#L343-L375)); Rust groups globally by `peerGroup` and clusters rows by top-edge delta `|y - anchor.y| <= 8px` ([audit.rs](file:///Users/admin/w/spatial-check/crates/spatial-check/src/audit.rs#L416-L424,L568-L585)).
5. **`ALIGNMENT_DRIFT`:** Rust checks 5 edges (including `centerX`) and checks distant siblings if they share `gridRow`/`gridCol` ([diff.rs](file:///Users/admin/w/spatial-check/crates/spatial-check/src/diff.rs#L408-L435)). JS checks only 4 edges (no `centerX`), ignores `gridRow`/`gridCol`, and requires `afterDelta - beforeDelta > noiseFloorPx` ([diff.mjs](file:///Users/admin/w/spatial-check/packages/spatial-check/src/diff.mjs#L230-L270)).
6. **Worsening pre-existing defects in `diff()`:** Rust flags pre-existing clips/overflows/crushes/asymmetry if they get worse by `>= 3px` ([diff.rs](file:///Users/admin/w/spatial-check/crates/spatial-check/src/diff.rs#L485-L725)). JS only checks whether the ID wasn't already broken in `before` ([diff.mjs](file:///Users/admin/w/spatial-check/packages/spatial-check/src/diff.mjs#L309-L397)) — so if a broken element gets 100px *more* broken, JS says `ok: true`!
7. **Non-leaf sibling overlaps in `diff()`:** Rust checks all non-floating siblings ([diff.rs](file:///Users/admin/w/spatial-check/crates/spatial-check/src/diff.rs#L123-L144)), while JS only checks `isLeaf` siblings ([diff.mjs](file:///Users/admin/w/spatial-check/packages/spatial-check/src/diff.mjs#L95-L100)).
8. **Metrics JSON keys:** Metric field names don't match across engines (e.g., Rust `overflowPx`/`spreadPx`/`overflowXPx` vs. JS `overflowRightPx`/`deltaPx`/`clipXPx`).

---

### Deep Dive 2: Subtle Real-World Layout Blind Spots

Even if you only use the JS engine, keep these code-level limitations in mind:

1. **Overlapping multi-child containers are invisible to `audit()`:**
   `UNINTENDED_OVERLAP` only checks **leaf** siblings (`isLeaf === true`) sharing the exact same `parentId` ([audit.mjs](file:///Users/admin/w/spatial-check/packages/spatial-check/src/audit.mjs#L95), [audit.rs](file:///Users/admin/w/spatial-check/crates/spatial-check/src/audit.rs#L163)). If two `<div class="card">` elements (each containing an `<h2>` and `<p>`) crash into each other, neither card is a leaf, and their inner text elements have *different* `parentId`s — so **zero overlap is reported**.
2. **`GRID_ROW_CRUSH` false-positive risk on `grid-template-rows: auto`:**
   [probe.mjs](file:///Users/admin/w/spatial-check/packages/spatial-check/src/probe.mjs#L53-L56,L108) parses `getComputedStyle(parent).gridTemplateRows` looking for `px` values to detect "fixed pixel row tracks." In browsers, `getComputedStyle().gridTemplateRows` *always* returns resolved pixel lengths even when CSS specifies `auto` or `1fr`! Combined with JS's `Math.max(rect.h, scrollHeight)`, any grid item with internal scroll or overflow in an `auto` track can trigger `GRID_ROW_CRUSH`.
3. **Blind to Shadow DOM & `<iframe>`s:**
   The DOM walker only iterates `el.children` ([probe.mjs](file:///Users/admin/w/spatial-check/packages/spatial-check/src/probe.mjs#L159)). Web Components with shadow roots and embedded iframes are skipped completely.
4. **80-character cutoff on `FORBIDDEN_TEXT`:**
   `readText()` truncates `textSnippet` to 80 characters ([probe.mjs](file:///Users/admin/w/spatial-check/packages/spatial-check/src/probe.mjs#L71)). A leaked token at character 85 of a paragraph will never be caught.
5. **Fragile fallback IDs for `diff()`:**
   Elements without `data-testid` or `id` are identified by `tag:nth-of-type(n)` ([probe.mjs](file:///Users/admin/w/spatial-check/packages/spatial-check/src/probe.mjs#L35-L51)). Inserting a banner or extra list item shifts indices, causing `diff()` to compare unrelated elements or miss matches.
6. **Intentional negative-margin / `position: sticky` overlaps:**
   `isFloating` only treats `fixed`, `absolute`, and popovers as floating ([probe.mjs](file:///Users/admin/w/spatial-check/packages/spatial-check/src/probe.mjs#L102)). Intentional overlapping avatar stacks or sticky headers using `position: sticky` or negative margins will need `data-spatial-ignore`.

---

### Deep Dive 3: Packaging, CLI, MCP & DX Gaps

- **Hardcoded personal machine path in `playwright.mjs`:** [loadPlaywright()](file:///Users/admin/w/spatial-check/packages/spatial-check/src/playwright.mjs#L249-L253) falls back to `/Users/antonkr/w/origami-desktop-v2/shell/node_modules/...`. Because `package.json` declares no `devDependencies`, running browser tests on any other machine immediately fails unless Playwright is installed separately or `PLAYWRIGHT_PATH` is set. (This also shows the library was extracted from `origami-desktop-v2`, alongside `examples/origami-adapter.mjs`.)
- **Missing CLI `capture` / `record` commands:** [cli.mjs](file:///Users/admin/w/spatial-check/packages/spatial-check/src/cli.mjs#L12-L19) supports `audit`, `diff`, `replay`, and `mcp`, but gives no CLI way to generate `before.json`/`after.json` or record a journey directory.
- **SPA wait limitation in CLI & MCP:** Both [cli.mjs](file:///Users/admin/w/spatial-check/packages/spatial-check/src/cli.mjs#L106) and [mcp.mjs](file:///Users/admin/w/spatial-check/packages/spatial-check/src/mcp.mjs#L62) use `page.goto(url, { waitUntil: 'load' })` with no option to wait for a selector or network idle — client-rendered apps that load data asynchronously may be audited while showing a loading spinner.
- **Limited MCP arguments:** `spatial_audit` and `spatial_diff` in [mcp.mjs](file:///Users/admin/w/spatial-check/packages/spatial-check/src/mcp.mjs#L14-L59) don't expose `ignoreSelectors`, `rootSelector`, custom thresholds, or multi-step interactions (`beforeAction`/`afterAction` only click a single selector).
- **Latency claims vs. code:** Every viewport capture awaits 2 `requestAnimationFrame` calls ([playwright.mjs](file:///Users/admin/w/spatial-check/packages/spatial-check/src/playwright.mjs#L33-L37,L74)), which is ~33ms/viewport at 60Hz before DOM traversal or IPC — still dramatically faster than pixel screenshots or vision LLMs, just not `~1.5 ms/viewport`.
- **Minor doc/test oversights:**
  - [README.md](file:///Users/admin/w/spatial-check/README.md#L18-L81) says *"5 Ways to Use It"* and then lists **6** numbered sections.
  - [package.json](file:///Users/admin/w/spatial-check/packages/spatial-check/package.json#L48) `npm test` omits `test/parity.test.mjs`.
  - [Cargo.toml](file:///Users/admin/w/spatial-check/crates/spatial-check/Cargo.toml#L4) specifies Rust `edition = "2024"` (requires Rust 1.85+).

---

## 5. Verification Results (Run Against This Workspace)

| Suite | Command | Result | Notes |
|---|---|---|---|
| **JS Unit Tests** | `node --test packages/spatial-check/test/unit.test.mjs` | **13 / 13 PASS** (~10 ms) | Covers all 8 audit rules, 7 diff rules, VC-11 coincidental alignment, recordings/tampering/symlinks, formatters, Origami adapter. |
| **Rust ↔ JS Parity** | `node --test packages/spatial-check/test/parity.test.mjs` | **2 / 2 PASS** | Passes against the prebuilt `target/release/spatial-check-core` Mach-O arm64 binary on its 2 fixtures (does not test the divergences listed in §4). |
| **JS Browser E2E** | `node --test packages/spatial-check/test/browser.test.mjs` | **0 / 10 (Blocked)** | Fails in `before()` hook: `Playwright is required for live browser audits. Install "playwright" or set PLAYWRIGHT_PATH.` |
| **Rust Test Suite** | `cargo test` | **Not runnable here** | `cargo` is not installed in this environment's PATH. |

---

## 6. Bottom Line & Recommended Next Steps

**Bottom line:** `spatial-check` has a genuinely strong, practical core idea — fast, zero-dependency geometric layout linting with a smart intentional-vs-coincidental alignment filter and clean Playwright/MCP ergonomics. As a **v0.1 prototype extracted from an internal desktop app**, the pure JS engine + Playwright integration is already usable today for catching real responsive/clipping/overlap bugs. However, the "1:1 Rust/JS parity" and "zero-boilerplate standalone CLI" claims are ahead of the actual implementation.

If you plan to adopt or harden `spatial-check`, the highest-leverage fixes in priority order are:
1. **Pick one source of truth for the engine** — either compile the Rust core to WASM/N-API for JS, or lock down a shared JSON test corpus (covering thresholds, option names, metrics, edge cases, and recording manifests) so Rust and JS can't drift apart.
2. **Unify the recording format** (`journey.json` schema + `blobs/<sha256>.json` naming + atomic writes in JS) and add `spatial-check capture` / `spatial-check record` commands to [cli.mjs](file:///Users/admin/w/spatial-check/packages/spatial-check/src/cli.mjs).
3. **Fix the top geometric blind spots:** detect overlaps between non-leaf sibling containers (not just leaves), exempt `overflow-y: auto|scroll` from JS `GRID_ROW_CRUSH`, and handle Shadow DOM / longer text snippets for `FORBIDDEN_TEXT`.
4. **Clean up packaging:** remove the hardcoded `/Users/antonkr/...` paths in [playwright.mjs](file:///Users/admin/w/spatial-check/packages/spatial-check/src/playwright.mjs#L251-L252), add `playwright` to `devDependencies` (or document `PLAYWRIGHT_PATH` clearly), and add `parity.test.mjs` to `package.json` scripts.
