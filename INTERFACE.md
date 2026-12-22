# `spatial-check` Canonical Interface Contract

This document defines the exact, language-neutral data shapes and behavioral guarantees shared between the Rust crate (`crates/spatial-check`) and the zero-dependency JavaScript/TypeScript package (`packages/spatial-check`).

## Deep-Module Seams

1. **Seam 1 — `SpatialSnapshot` (Runtime → Engine):** Any UI runtime (DOM/Playwright/CDP, Electron/Tauri WebView, recorded JSON, or native rect tree) produces `SpatialSnapshot[]` — one per viewport width.
2. **Seam 2 — Pure Engine (3 functions, zero side effects):**
   - `audit(snapshots, options?) -> AuditReport` (single-state layout lint, no baseline required)
   - `diff(before, after, options?) -> DiffReport` (before/after regression detection with Intentional vs. Coincidental Alignment Filter)
   - `record(dir, bundle)` / `replay(dir)` (SHA-256 content-addressed state & journey recordings for offline CI)

---

## 1. `SpatialSnapshot` & `SpatialNode`

```json
{
  "viewportId": "mobile-390",
  "viewportWidthPx": 390,
  "viewportHeightPx": 844,
  "url": "http://127.0.0.1:3000/checkout",
  "nodes": [
    {
      "id": "[data-testid=\"hero-title\"]",
      "parentId": "[data-testid=\"hero-section\"]",
      "tag": "h1",
      "role": "heading",
      "label": "Hero title",
      "rect": { "x": 24, "y": 80, "w": 342, "h": 48 },
      "display": "block",
      "position": "static",
      "overflow": "visible",
      "overflowX": "visible",
      "overflowY": "visible",
      "scrollWidth": 342,
      "clientWidth": 342,
      "scrollHeight": 48,
      "clientHeight": 48,
      "isLeaf": true,
      "isInteractive": false,
      "isPopover": false,
      "isFloating": false,
      "ignored": false,
      "clipIntent": null,
      "allowsOverlap": false,
      "peerGroup": null,
      "gridRow": 1,
      "gridCol": 1,
      "gridRowTrackPx": null,
      "textSnippet": "Hero title"
    }
  ]
}
```

### Invariants
- `parentId` is the nearest ancestor that has a box, so `display: contents` elements are skipped and their children attach to the enclosing box. Top-level nodes have `parentId: null` and count as siblings of each other.
- An invisible (`visibility: hidden`) or zero-size element is kept with `ignored: true` only when it has visible descendants.
- Only **visible** nodes are included (`display !== 'none'`, `visibility !== 'hidden'`, `opacity > 0`, non-zero rect unless `isInteractive` for `TARGET_TOO_SMALL` checks).
- Coordinates are in CSS pixels relative to the document top-left (`getBoundingClientRect()` + `window.scrollX/Y`), except `viewportRect` (optional) for fixed/popover viewport-edge checks.
- Nodes with `ignored: true` are excluded from every check. The probe sets it for `data-spatial-ignore`, `options.ignoreSelectors`, visually hidden content (`sr-only`), and elements entirely outside any area the user can scroll to (skip links, closed off-canvas drawers). A popover off-screen is still checked unless it is `aria-hidden` or `inert`.
- `clipIntent` (`"x"`, `"y"`, `"both"`) marks content cut on purpose by `text-overflow: ellipsis`, line clamping or `clip-path`; `CONTAINER_CLIP` skips that axis.
- `allowsOverlap` marks floats, sticky elements and inline text wrapped over several lines, whose bounding boxes legitimately intersect siblings.
- `gridRowTrackPx` is set only when every row the item spans has a fixed authored size. `auto`, `fr` and `minmax()` rows grow with their content and cannot be crushed.
- An automatic `peerGroup` holds in-flow items of a row or grid with the same tag, first class and width (within 2%). `data-spatial-peer-group` groups items regardless of width.

---

## 2. Finding Kinds

### A. Single-State `audit(snapshots, options?)`
| Kind | Meaning | Default Enabled |
|---|---|---|
| `HORIZONTAL_OVERFLOW` | Visible node right edge exceeds `viewportWidthPx + tolerancePx` (or `x < -tolerancePx`) | Yes |
| `UNINTENDED_OVERLAP` | Two non-floating sibling leaf nodes intersect by `> overlapFloorPx` on both axes | Yes |
| `CONTAINER_CLIP` | Node with `overflow: hidden/clip` has `scrollWidth > clientWidth + clipTolPx` or `scrollHeight > clientHeight + clipTolPx`, or a direct child extends outside its clipped bounds | Yes |
| `POPOVER_CLIP` | Open popover (`isPopover: true`, e.g. `role="menu"\|"listbox"\|"dialog"\|"tooltip"`) clipped by viewport bounds or an `overflow: hidden/clip` ancestor | Yes |
| `GRID_ROW_CRUSH` | Grid item height exceeds its fixed pixel row track (`gridRowTrackPx`) by `> noiseFloorPx` | Yes |
| `PEER_ASYMMETRY` | Items sharing `peerGroup` in the same horizontal band diverge in height by `> peerAsymmetryPx` | Yes |
| `TARGET_TOO_SMALL` | Visible interactive control (`button`/`a`/`input`) smaller than `minTargetPx` (default `24 px`) | Opt-in (`minTargetPx`) |
| `FORBIDDEN_TEXT` | Visible `textSnippet` matches a caller-supplied forbidden regex (e.g. raw IDs or `{{token}}` leaks) | Opt-in (`forbiddenText`) |

### B. Regression `diff(before, after, options?)`
Elements are matched by identity: test ids and DOM ids first, then siblings by kind and text, so adding or removing a sibling does not shift the comparison. Findings use the ids of `after`.

Compares matched viewports (`viewportId` or closest `viewportWidthPx`) with the **Intentional vs. Coincidental Alignment Filter** (same `parentId`, proximity `<= 96 px`, perpendicular overlap `>= 25%`, noise floor `3 px`):
- `OVERLAP` — NEW sibling overlap not present in `before`
- `GAP_COLLAPSE` — intentional gap (`>= 8 px` before) crushed below `minGapPx` (or by `>= 50%`)
- `ALIGNMENT_DRIFT` — siblings aligned within `2 px` in `before` (within `64 px` distance, same `parentId`) drifted by `> 3 px` in `after`. Siblings sharing a grid row or column are compared at any distance
- `CONTAINER_CLIP` — NEW overflow/clip introduced in `after`
- `GRID_ROW_CRUSH` — NEW grid track crush in `after`
- `PEER_ASYMMETRY` — NEW height divergence across `peerGroup` siblings
- `BREAKPOINT_OVERFLOW` — NEW horizontal overflow at a non-base (or any) viewport in `after`

---

## 3. Return Shape

```ts
interface SpatialReport {
  ok: boolean;               // true when error-severity findings === 0
  mode: 'audit' | 'diff';
  durationMs: number;
  viewportsChecked: string[];
  findings: Finding[];
}
```
Every `Finding` includes `{ kind, severity, viewportId, nodeId, secondaryNodeId?, message, metrics }`, keeping reports compact (~300–500 tokens for AI agents) and deterministic across Rust & JS. Both engines return identical reports, including `message` and `metrics`; `packages/spatial-check/test/engine-parity.test.mjs` checks this on random layouts. JS is the reference engine.

The Rust/WASM engine rejects `forbiddenText` patterns that use lookaround or backreferences, because the `regex` crate cannot run them.

---

## 4. Canonical Defaults & Unified Recording Format (v1)

### Shared Default Thresholds
- `tolerancePx` / `overflowTolPx`: `2`
- `overlapFloorPx`: `2`
- `clipTolPx`: `2`
- `noiseFloorPx`: `3`
- `peerAsymmetryPx`: `8`
- `minGapPx` (`diff`): `2`
- `gapMinBeforePx` / `minGapBeforePx`: `8`
- `proximityMaxPx` / `maxGapProximityPx`: `96`
- `alignMaxDistPx` / `alignMaxDistancePx`: `64`

### Unified Recording Layout (`saveRecording` / `replayRecording`)
- `blobs/<sha256>.json` — content-addressed UTF-8 JSON for each `SpatialSnapshot` (written atomically via temp-file + `fsync` + `rename` with symlink guards).
- `journey.json` — manifest with `{ schemaVersion: 1, name, createdAt?, description?, rules?, steps: [{ name, snapshotHashes, diffFromPrev?, expectedFindings?, rules?, diffRules?, failures? }] }`. Both JS and Rust also accept legacy aliases (`version`, `id`, `auditOptions`, `snapshotBlobs`, and extensionless `blobs/<sha256>`) on read.
  - `rules` on a step replaces the manifest's `rules`; `diffRules` lists the `diff()` kinds checked against the previous step.
  - `failures: [{ kind, message }]` holds failures seen live that snapshots cannot reproduce (semantic assertions, actions). A step with any `failures` fails on replay.
  - A regex in `forbiddenText` is stored as `{ pattern, flags }`.
