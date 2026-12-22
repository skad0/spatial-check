# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

## [0.5.0] - 2026-12-22

### Added
- **oracle:** warn about sections that collapse to zero height (fb50c6d)
- **oracle:** warn about words split over several lines (500e746)
- **oracle:** report text hidden behind another element (e895de0)
- **oracle:** name the element that a page wrapper cuts off (20935bc)
- **probe:** let callers choose which attributes name an element (2a0987f)
- **playwright:** run a function at each viewport before capture() measures (4bd3e35)
- **oracle:** let callers choose the severity of each rule (58da71c)

### Changed
- `audit` finds more, so pages that passed before may get new findings. `TEXT_OCCLUDED` (text hidden behind another element) is an error. `BROKEN_WORD` and `SECTION_COLLAPSE` are warnings, which do not fail a check. All three are part of `layout: strict`.
- Content cut off by a wrapper around the whole page is `HORIZONTAL_OVERFLOW` on the element itself. It used to be `CONTAINER_CLIP` on the wrapper, so check any `--fail-on`, `rules` or `expectedFindings` that name that rule.
- Text placed on top of a picture or panel is no longer `UNINTENDED_OVERLAP`.
- An unknown severity in `rules`, such as `{ PEER_ASYMMETRY: 'warn' }`, throws. Any text used to turn the rule on as an error.
- **`.ui` specs:** mistakes that made a check pass without checking anything are now errors: a missing comma between strings, empty text, `see outside`, invalid or unquoted `forbid` patterns, names declared twice, flows without states or that start at a state without an entry, and `click|press Enter`. The `explicit` strategy fails when a spec has no flows.
- **Native drivers:** `see` no longer matches identifiers such as Android resource ids, which are not visible; actions still accept an exact one. Opening a deep link stops the app first when you set `packageName` or `bundleId`. `fill` replaces the text in a field. Android and iOS switches have the role `switch`, which `checkbox` also matches.
- **Rust crate:** `RuleFilter::Toggle` holds a `RuleSetting` instead of a `bool`, `FindingKind` has three new kinds, and `SpatialNode`, `SpatialSnapshot`, `AuditOptions` and `DiffOptions` have new fields.

### Fixed
- **iOS driver:** it now reads what WebDriverAgent really sends. Elements had no role, hidden ones counted as visible and tap sizes were never checked.
- **iOS debug bridge:** it answers only on the machine it runs on. It used to serve the screen's content to the network, so replace the copy in your app.
- **Android driver:** a failed UI dump is a failed step instead of an empty screen that passes.
- `base "shop://"` opens `shop://cart` instead of `shop:/cart`.
- **stateflow,drivers:** correct false passes and broken actions in specs and native drivers (c06957e)
- **oracle:** correct false passes, false alarms and slow captures in the new rules (0388311)

## [0.4.0] - 2026-12-22

### Added
- **oracle:** report content that spills out of its container onto other content (a20d8e2)

### Changed
- `UNINTENDED_OVERLAP` and `OVERLAP` now also report content that spills out of its container onto other content, such as text running into the next table cell. Pages that passed before may get new findings.

## [0.3.0] - 2026-12-22

### Breaking changes
- **`.ui` specs:** unknown roles, unquoted `see` text, unknown verbs in `entry:` and `setup`, and `fill` without a value are now errors. They used to be accepted and then never matched, so `not see alrt "Failed"` always passed.
- **Stateflow results:** an action that cannot be performed is now a failed step (`ACTION_FAILED`, exit code 1) instead of an exception. Coverage counts only what every viewport reached, and run names end in `@<width>` when there are several viewports.
- **Web driver:** a browser the driver launches starts every run without cookies or storage. Pass `isolate: false` for the old behaviour.
- **Replay:** recordings keep each step's rules and failures, so replaying a failed run now fails.
- **Rust crate and WASM:** findings use the same `message` text and `metrics` keys as the JS engine (for example `overflowRightPx` instead of `overflowPx`). `peer_band_tol_px` is gone; `AuditOptions`, `DiffOptions`, `SpatialNode` and `RecordedStepManifest` have new fields. WASM throws on regex features it cannot run.
- **runner:** run the whole plan once per viewport and keep the page size through capture() (63a24af)
- **cli:** reject unknown flags, unknown rule kinds and malformed values with exit code 2 (d7055d9)

### Added
- **release:** list breaking changes first and carry over hand-written [Unreleased] notes (d17e932)
- **runner:** retry see/not see until they hold and wait for fonts and finite animations (307fcc1)
- **driver-web:** isolate storage between runs and load each entry page once (6b4d926)
- **runner:** report failed actions as ACTION_FAILED steps and re-plan around them (a6edf60)

### Changed
- **example:** keep the phone top bar inside the screen with wider system fonts (008ac3a)
- rewrite the documentation as task-first guides checked against the code (d2ed50b)
- **example:** rebuild the React reference app with data states, validation, settings and mobile navigation (8504eef)
- share CLI and reporter helpers and remove the closed v0.1 audit log (3822fb3)
- add private React 19 + Vite multi-step E2E reference app (examples/react-app) (9bc61c6)
- add HTML visual report screenshots to READMEs and polish viewport column wrapping (1e01848)

### Fixed
- **web:** treat native dialogs as popovers and closed off-canvas drawers as not visible (a8c5f8d)
- **drivers:** use Android override density, quote shell text, support desktop wait and skip hover on touch (97efe32)
- **diff:** match elements by identity so added or removed siblings do not shift the comparison (7845724)
- **oracle:** stop flagging deliberate CSS patterns and use authored grid track sizes (9b43332)
- **drivers:** fetch the Android Tier 2 hook by default and skip rules native drivers cannot evaluate (87b3e00)
- **probe:** capture boxes under display:contents and hidden parents, and compare body-level siblings (195190b)
- **semantics:** match full text, scope container items, and name native form controls (1d905a3)
- **recordings:** replay each step's rules, diff rules and live failures so replay matches the live verdict (94cdcdf)
- **engine:** make Rust/WASM reports identical to JS and honour rules, flags and unsupported patterns (ab575f7)
- **dsl:** reject targets, verbs and roles that could never match and keep layout rules with inline always (b090da4)

## [0.2.0] - 2026-12-19

### Added
- **reporters:** add GitHub SARIF 2.1.0 report output (--sarif) for spatial-check & stateflow (ec1ca3c)
- **reporters:** add JUnit XML report output (--junit) for spatial-check & stateflow (8999765)
- **reporters:** add self-contained HTML visual report (--html) for spatial-check & stateflow (af55dce)

### Changed
- add Appium 2 / WebdriverIO adapter for Android & iOS layout audits and Stateflow runs (57a3ccd)
- document --html, --junit, --sarif CLI flags, exports & upload-sarif usage (cf18a0c)
- remove hardcoded GitHub issue lists from README and decision registry (4576244)
- add concise CLI flags and programmatic API reference to README, trim duplication (a6232b4)
- add top quicklinks, package chains diagram, and output/report formats table to README (66543a3)
- rewrite root and all 6 package READMEs for standalone vs combined usage and verified driver APIs (37f6b4d)

### Fixed
- **reporters,runner:** harden SVG pattern IDs, --flag=value parsing, memory retention & browser cleanup (6539ca1)

## [0.1.2] - 2026-12-19

### Changed
- docs,fix: update install/usage guides for @spatial-check/*, fix npx CLI symlinks and TS declarations (7b44b50)
- **packages:** scope flagship package as @spatial-check/core so all 6 npm packages share @spatial-check (d29cf3a)
- **packages:** scope stateflow and driver packages under @spatial-check & make npm publish idempotent (05d1f1c)

## [0.1.1] - 2026-12-19

### Added
- **wasm:** compile crates/spatial-check to wasm32-unknown-unknown with zero-dep WebAssembly JS loader (b877a72)
- **driver-desktop:** add macOS AXUIElement & Windows UIA Tier-1 mappers, AppDriver & fixture tests (5118614)
- **driver-ios:** add WDA XCUIElementSnapshot mapper, reference Swift #if DEBUG Tier-2 bridge, AppDriver & fixture tests (3aea40a)
- **driver-android:** add UIAutomator2 XML -> SpatialSnapshot mapper, ADB AppDriver & fixture tests (702dda4)
- **stateflow:** add CLI (run/graph/validate/replay/mcp), stdio MCP server & example .ui specs (8c135c3)
- **driver-web:** build Playwright+CDP AppDriver (Web & Electron) with semantic locators, Shadow DOM semantics & checkout.html scene (7afd11d)
- **stateflow:** add capability-tiered AppDriver contract, semantic evaluator, dual fast oracle runner & compact formatter (494fb18)
- **stateflow:** implement smart, all-paths, explicit, and seeded fuzz planners with trace shrinking (f66f644)
- **stateflow:** implement .ui DSL parser, multi-trigger/alias expander, JSON StateGraph IR & Mermaid exporter (28df459)
- **cli:** remove hardcoded Playwright paths, add capture/record subcommands & --wait-for/--ignore flags (7480cc8)
- **conformance:** unify JS/Rust defaults, option aliases, v1 recording schema, atomic JS writes & parity suite (e4ce52e)
- **probe:** add Shadow DOM, same-origin iframe traversal, full-text forbidden matching & fixed-track grid detection (980b255)
- initial standalone spatial-check library (Rust + JS/TS parity, DOM probe, Playwright/CDP, CLI & MCP) (2ea656b)

### Changed
- **examples:** unslop and consolidate docs, add .ui spec reference, 1-prompt agent setup & extended examples (b6f3d7e)
- **e2e:** add live Chromium Stateflow E2E suite for checkout.ui & journey.ui and Playwright devDependency (e80c89d)
- **workflow:** link GitHub issues #1-#14 in decision registry and add agent-queue helper (9ff32a5)
- add project analysis, Stateflow DSL design spec, and agentic workflow (45be03b)

### Fixed
- **oracle:** detect non-leaf sibling overlaps, exempt scrollable grid cells, and catch worsening diff regressions (4cb671e)

## [0.1.0] - 2026-12-19

### Added
- Pure geometry layout oracle (`spatial-check`) in JavaScript and Rust (`crates/spatial-check`) covering horizontal overflow, sibling & non-leaf container overlap, container clip, popover clip, CSS Grid row crush, peer asymmetry, tap-target size, forbidden text, and before/after regression `diff()` with the intentional-vs-coincidental alignment filter.
- Zero-dependency WebAssembly core (`wasm32-unknown-unknown`) with transparent `loadWasmEngine()` JS loader and automatic pure-JS fallback.
- Upgraded self-contained DOM probe supporting open Shadow DOM, same-origin `<iframe>` coordinate translation, >80-char `FORBIDDEN_TEXT` preservation, and fixed-px vs. `auto` CSS Grid row track detection.
- Unified v1 SHA-256 content-addressed recording format (`journey.json` + `blobs/<sha256>.json`) with symlink/path-traversal guards and atomic writes across JS and Rust.
- `stateflow` `.ui` declarative DSL parser (`StateGraphIR` + Mermaid `stateDiagram-v2`), multi-trigger & alias combinations (`click|tap`, `press Escape | click outside`, `alias`, `then` chains), companion hooks (`do fn()`), and 4 graph planners (`smart`, `all-paths`, `explicit`, seeded `fuzz` + trace shrinking).
- Capability-tiered `AppDriver` contract (`tier1-bounds` vs `tier2-full-layout`) with 4 platform drivers: `@spatial-check/driver-web` (Playwright/CDP for Web & Electron/Tauri), `@spatial-check/driver-android` (ADB/UIAutomator2), `@spatial-check/driver-ios` (WDA/XCTest + reference `#if DEBUG` Swift `UIWindow` Tier-2 bridge), and `@spatial-check/driver-desktop` (macOS `AXUIElement` & Windows UIA).
- CLIs (`spatial-check`, `stateflow`) and stdio JSON-RPC 2.0 MCP servers for AI coding agents (`spatial_audit`, `spatial_diff`, `stateflow_validate`, `stateflow_graph`, `stateflow_run`).
- Concise `.ui` spec language reference (`docs/SPEC_LANGUAGE.md`), 1-prompt AI agent setup guide (`docs/AGENT_SETUP_PROMPT.md`), and extended multi-state examples (`examples/`).

[Unreleased]: https://github.com/skad0/spatial-check/compare/v0.5.0...HEAD
[0.5.0]: https://github.com/skad0/spatial-check/compare/v0.4.0...v0.5.0
[0.4.0]: https://github.com/skad0/spatial-check/compare/v0.3.0...v0.4.0
[0.3.0]: https://github.com/skad0/spatial-check/compare/v0.2.0...v0.3.0
[0.2.0]: https://github.com/skad0/spatial-check/compare/v0.1.2...v0.2.0
[0.1.2]: https://github.com/skad0/spatial-check/compare/v0.1.1...v0.1.2
[0.1.1]: https://github.com/skad0/spatial-check/releases/tag/v0.1.1
[0.1.0]: https://github.com/skad0/spatial-check/releases/tag/v0.1.0
