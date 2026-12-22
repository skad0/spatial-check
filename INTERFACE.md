# Data formats

The JSON shared by the probe, both engines, the drivers and recordings. To check something other than a web page, produce a snapshot like this one.

## Snapshot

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
      "inkRect": { "x": 24, "y": 83, "w": 118, "h": 42 },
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
- `inkRect` is where the element paints content: its box for controls and media, the bounds of its visible text otherwise. Text can reach outside `rect`. Parts cut off by clipping ancestors or `clip-path` are excluded, and it is `null` when nothing is painted. Optional: without it, spilled content is not checked.
- `clipIntent` (`"x"`, `"y"`, `"both"`) marks content cut on purpose by `text-overflow: ellipsis`, line clamping or `clip-path`; `CONTAINER_CLIP` skips that axis.
- `allowsOverlap` marks floats, sticky elements and inline text wrapped over several lines, whose bounding boxes legitimately intersect siblings.
- `isPageWrapper: true` marks a box that holds all in-flow content of `body`, spans the viewport and has `overflow-x: hidden` or `clip`. It is absent on every other element. Such a box does not contain its contents sideways: what passes the edge of the viewport is `HORIZONTAL_OVERFLOW`. `inkRect` is not cut at its sides.
- `occludedBy: { id, coveredPx, textPx }` names the opaque element in front of this one's text, with the length of text it hides and the length of all its lines. A snapshot with `measuresHiddenText: true` has this wherever text is hidden. Without that mark, text on top of a picture cannot be told from text behind it, and both are `UNINTENDED_OVERLAP`.
- `brokenWord: { word, lines }` is the first word in the element's text that is split over several lines. Absent when there is none.
- `isCollapsed: true` marks a section without height whose content is missing. It is absent on every other element.
- `isTransformed: true` marks a box placed or moved by a CSS transform. It is absent on every other element.
- `gridRowTrackPx` is set only when every row the item spans has a fixed authored size. `auto`, `fr` and `minmax()` rows grow with their content and cannot be crushed.
- An automatic `peerGroup` holds in-flow items of a row or grid with the same tag, first class and width (within 2%). `data-spatial-peer-group` groups items regardless of width.

---

## Findings

[docs/RULES.md](docs/RULES.md) lists the kinds and their thresholds. `audit()` reports all it finds; `diff()` pairs snapshots by `viewportId`, or else by the closest width, and reports what is new or at least `noiseFloorPx` worse. Findings from `diff()` use the ids in `after`.

## Report

```ts
interface SpatialReport {
  ok: boolean;               // true when error-severity findings === 0
  mode: 'audit' | 'diff';
  durationMs: number;
  viewportsChecked: string[];
  findings: Finding[];
}
```
Every `Finding` is `{ kind, severity, viewportId, nodeId, secondaryNodeId?, message, metrics }`. Both engines return identical reports, including `message` and `metrics`; `packages/spatial-check/test/engine-parity.test.mjs` checks this on random layouts. JS is the reference engine.

The Rust/WASM engine rejects `forbiddenText` patterns that use lookaround or backreferences, because the `regex` crate cannot run them.

---

## Recording

```text
recording/
├── journey.json          the manifest
└── blobs/<sha256>.json   one snapshot each, named by its hash
```

```json
{
  "schemaVersion": 1,
  "name": "Checkout",
  "createdAt": "2026-12-22T10:00:00.000Z",
  "rules": {},
  "steps": [
    {
      "name": "smart-1@390:Cart",
      "snapshotHashes": ["9f2c…"],
      "rules": { "minTargetPx": 24, "forbiddenText": [{ "pattern": "undefined", "flags": "i" }] },
      "diffFromPrev": true,
      "diffRules": ["ALIGNMENT_DRIFT"],
      "failures": [{ "kind": "SEMANTIC_MISSING", "message": "see \"Pay\" failed: …" }]
    }
  ]
}
```

| Field of a step | Meaning |
|---|---|
| `rules` | Audit options for this step. Replaces the top-level `rules` |
| `diffFromPrev`, `diffRules` | Compare with the previous step, checking only these kinds, with the severities set in `rules` |
| `expectedFindings` | The step passes if the audit finds exactly these. If the list is empty, warnings are allowed |
| `failures` | Failures seen live that geometry cannot reproduce. A step that has any fails on replay |

Replay checks each blob against its hash and refuses symlinks and paths outside the directory. Files are written to a temporary name and renamed, so an interrupted recording leaves no partial blobs.

Older recordings also replay: `version`, `id`, `auditOptions` and `snapshotBlobs` are accepted for the current names, and blobs may lack the `.json` extension.
