# Initial v0.1 Audit (`spatial-check`) — Historical Record & Resolution Status

> **Status:** All gaps identified in this initial pre-M0 audit have been **resolved in Milestones M0–M3** (`#2`–`#16`). Kept concisely as a ground-truth record of what changed and why.

| Original v0.1 Finding | Resolution | Shipped In |
|---|---|---|
| `UNINTENDED_OVERLAP` missed overlapping non-leaf sibling containers (cards/sections) | Extended `audit()` & `diff()` to check non-leaf container siblings (skipping inline wrappers) with $O(N \log N)$ sweep-line | `#2` (`4cb671e`) |
| JS `GRID_ROW_CRUSH` false-positived on `overflow-y: auto\|scroll` cells | Exempted vertically scrollable cells in JS matching Rust | `#2` (`4cb671e`) |
| JS `diff()` missed worsening pre-existing defects | Updated JS `diff()` to flag clips, crushes, asymmetry & overflows that worsen by `>= noiseFloorPx` | `#2` (`4cb671e`) |
| `probe.mjs` blind to Shadow DOM, iframes, >80-char `FORBIDDEN_TEXT`, and `auto` grid rows | Added open `shadowRoot` + same-origin `iframe` traversal, 512-char + forbidden-window text retention, and authored fixed-vs-auto grid row detection | `#3` (`980b255`) |
| Rust ↔ JS recording format, defaults & option names drifted | Unified defaults (`clipTolPx: 2`, `peerAsymmetryPx: 8`, `minGapPx: 2`), option aliases, v1 `journey.json` + `blobs/<sha256>.json`, atomic JS writes & cross-replay parity tests | `#4`, `#15` (`e4ce52e`) |
| Hardcoded local machine fallback paths in `playwright.mjs` & missing CLI `capture`/`record` | Removed hardcoded local paths, added `capture`/`record` + `--wait-for`/`--ignore` CLI flags, updated README latency notes | `#5` (`7480cc8`) |
| JS never called Rust engine | Compiled `crates/spatial-check` to `wasm32-unknown-unknown` with zero-dep `loadWasmEngine()` loader & JS fallback | `#14` (`b877a72`) |
| No declarative state graph or cross-platform test framework | Built `packages/stateflow` (`.ui` DSL, planners, dual oracle, CLI, MCP) + Web/Electron, Android, iOS, and Desktop drivers | `#6`–`#13`, `#16` |

## Measured Real-World Performance (Headless Chromium on Apple Silicon)
- **Pure JS `audit()` (3 viewports):** `~0.23 ms`
- **Rust `cargo test` (17 tests incl. 200-node stress):** `0.31 s`
- **WASM `audit()` + `diff()` (200 nodes):** `< 6 ms`
- **Single-viewport DOM probe:** `~4.1 ms`
- **CDP 3-viewport capture (incl. 2-rAF layout settle):** `~31–33 ms / viewport`
- **MCP `spatial_audit`:** cold `~350 ms`, warm `~65 ms`
