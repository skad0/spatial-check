# 1-Prompt Agent Setup Guide

Paste the prompt below into your AI coding agent (**Claude Code**, **Codex**, **Cursor**, or **Antigravity**) inside any target app repo to install `spatial-check` + `stateflow`, wire up MCP tools, author your first `.ui` state spec, and run automated visual/layout verification in one shot.

---

## Copy-Paste Prompt (Web / Electron / Tauri)

```text
Set up automated geometry-first visual & state-based UI testing in this repository using `spatial-check` and `stateflow` (from /path/to/spatial-check or git URL):

1. Detect how this app starts locally (dev server command + URL/port, or Electron CDP port) and check if Playwright Chromium is installed (`npx playwright install chromium` if missing).
2. Wire up the MCP server so you can self-verify UI changes in compact JSON (~300 tokens, no screenshot loops):
   - Stateflow MCP: `node <spatial-check-repo>/packages/stateflow/src/mcp.mjs` (`stateflow_validate`, `stateflow_graph`, `stateflow_run`)
   - Spatial-Check MCP: `node <spatial-check-repo>/packages/spatial-check/src/mcp.mjs` (`spatial_audit`, `spatial_diff`)
3. Inspect our main user-facing pages/routes and author an initial declarative spec at `tests/ui/app.ui` following `<spatial-check-repo>/docs/SPEC_LANGUAGE.md`:
   - Cover viewports `1280, 768, 390` (or desktop window widths for Electron).
   - Enable `always: layout: strict`, `tap >= 24px`, and `forbid /\{\{|undefined|NaN/` where appropriate.
   - Model 4–6 key states (idle, open menu/drawer, form interaction, modal/dialog) using semantic `see` / `not see` assertions, `keep: alignment, gaps` on state transitions, and `click|tap` + `press Escape | click outside` multi-trigger transitions.
   - If auth or test data is needed, put setup helpers in `tests/ui/app.hooks.mjs` and call them with `do ...()` so `app.ui` stays purely declarative.
4. Add package scripts:
   - `"test:ui": "node <spatial-check-repo>/packages/stateflow/src/cli.mjs run tests/ui/app.ui --record tests/ui/recordings --compact"`
   - `"test:ui:replay": "node <spatial-check-repo>/packages/stateflow/src/cli.mjs replay tests/ui/recordings"`
   - `"test:ui:graph": "node <spatial-check-repo>/packages/stateflow/src/cli.mjs graph tests/ui/app.ui --mermaid"`
5. Start the local app, validate `tests/ui/app.ui`, run `npm run test:ui` AND `npm run test:ui:replay`, fix any broken selectors or real layout bugs found, and report the Mermaid state graph + exact pass/fail metrics.
```

---

## Mobile / Native Desktop Variant (Add-On Lines)

Replace step 1 & 4 if targeting mobile or native desktop apps:

- **Android (`@spatial-check/driver-android`):** Verify `adb devices` shows an emulator/device, set `base "<scheme>://"` in `tests/ui/app.ui`, and instantiate `createAndroidDriver({ packageName: "<com.your.app>" })` (Tier-1 bounds via UIAutomator2 out of the box; pass `tier2HookUrl` for Compose/View clip internals).
- **iOS (`@spatial-check/driver-ios`):** Verify Xcode Simulator + WebDriverAgent (`http://127.0.0.1:8100`), instantiate `createIosDriver({ bundleId: "<com.your.app>" })`, and optionally drop `packages/drivers/driver-ios/swift/StateflowDebugBridge.swift` into your `#if DEBUG` target for Tier-2 `UILabel` truncation & `clipsToBounds` checks.
- **Native Desktop (`@spatial-check/driver-desktop`):** Instantiate `createDesktopDriver({ platform: "macos" | "windows", appName: "<AppName>", bridgeBin: "<ax-or-uia-bridge>" })`.
