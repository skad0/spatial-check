# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

## [0.1.0] - 2026-12-19

### Added
- Pure geometry layout oracle (`spatial-check`) in JavaScript and Rust (`crates/spatial-check`) covering horizontal overflow, sibling & non-leaf container overlap, container clip, popover clip, CSS Grid row crush, peer asymmetry, tap-target size, forbidden text, and before/after regression `diff()` with the intentional-vs-coincidental alignment filter.
- Zero-dependency WebAssembly core (`wasm32-unknown-unknown`) with transparent `loadWasmEngine()` JS loader and automatic pure-JS fallback.
- Upgraded self-contained DOM probe supporting open Shadow DOM, same-origin `<iframe>` coordinate translation, >80-char `FORBIDDEN_TEXT` preservation, and fixed-px vs. `auto` CSS Grid row track detection.
- Unified v1 SHA-256 content-addressed recording format (`journey.json` + `blobs/<sha256>.json`) with symlink/path-traversal guards and atomic writes across JS and Rust.
- `stateflow` `.ui` declarative DSL parser (`StateGraphIR` + Mermaid `stateDiagram-v2`), multi-trigger & alias combinations (`click|tap`, `press Escape | click outside`, `alias`, `then` chains), companion hooks (`do fn()`), and 4 graph planners (`smart`, `all-paths`, `explicit`, seeded `fuzz` + trace shrinking).
- Capability-tiered `AppDriver` contract (`tier1-bounds` vs `tier2-full-layout`) with 4 platform drivers: `@stateflow/driver-web` (Playwright/CDP for Web & Electron/Tauri), `@stateflow/driver-android` (ADB/UIAutomator2), `@stateflow/driver-ios` (WDA/XCTest + reference `#if DEBUG` Swift `UIWindow` Tier-2 bridge), and `@stateflow/driver-desktop` (macOS `AXUIElement` & Windows UIA).
- CLIs (`spatial-check`, `stateflow`) and stdio JSON-RPC 2.0 MCP servers for AI coding agents (`spatial_audit`, `spatial_diff`, `stateflow_validate`, `stateflow_graph`, `stateflow_run`).
- Concise `.ui` spec language reference (`docs/SPEC_LANGUAGE.md`), 1-prompt AI agent setup guide (`docs/AGENT_SETUP_PROMPT.md`), and extended multi-state examples (`examples/`).

[Unreleased]: https://github.com/skad0/spatial-check/compare/v0.1.0...HEAD
[0.1.0]: https://github.com/skad0/spatial-check/releases/tag/v0.1.0
