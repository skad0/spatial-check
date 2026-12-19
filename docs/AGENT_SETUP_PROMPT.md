# 1-Prompt Agent Setup Guide

Paste the prompt below into your AI coding agent (**Claude Code**, **Codex**, **Cursor**, or **Antigravity**) inside any target app repo to install `@spatial-check/stateflow` + `@spatial-check/driver-web`, wire up MCP tools, author your first `.ui` state spec, and run automated visual/layout verification in one shot. For a full working React 19 + Vite reference project (including a **What It Can & Cannot Test** guide), see [examples/react-app/README.md](../examples/react-app/README.md).

---

## Copy-Paste Prompt (Web / Electron / Tauri)

```text
Set up automated geometry-first visual & state-based UI testing in this repository using `@spatial-check/stateflow` and `@spatial-check/driver-web`:

1. Install dev dependencies (`npm install -D @spatial-check/stateflow @spatial-check/driver-web playwright`), detect how this app starts locally (dev server command + URL/port, or Electron CDP port), and ensure Playwright Chromium is installed (`npx playwright install chromium` if missing).
2. Wire up the stdio MCP servers in this repo's MCP config so you can self-verify UI changes in compact JSON (~300 tokens, no screenshot loops):
   - Stateflow MCP: `npx -y @spatial-check/stateflow mcp` (`stateflow_validate`, `stateflow_graph`, `stateflow_run`)
   - Spatial-Check MCP: `npx -y @spatial-check/core mcp` (`spatial_audit`, `spatial_diff`)
3. Inspect our main user-facing pages/routes and author an initial declarative spec at `tests/ui/app.ui`:
   - Cover viewports `1280, 768, 390` (or desktop window widths for Electron).
   - Enable `always: layout: strict`, `tap >= 24px`, and `forbid /\{\{|undefined|NaN/` where appropriate.
   - Model 4–6 key states (idle, open menu/drawer, form interaction, modal/dialog) using semantic `see` / `not see` assertions, `keep: alignment, gaps` on state transitions, and `click|tap` + `press Escape | click outside` multi-trigger transitions.
   - If auth or test data is needed, put setup helpers in `tests/ui/app.hooks.mjs` and call them with `do ...()` so `app.ui` stays purely declarative.
4. Add package scripts to `package.json`:
   - `"test:ui": "stateflow run tests/ui/app.ui --record tests/ui/recordings --compact"`
   - `"test:ui:ci": "stateflow run tests/ui/app.ui --record tests/ui/recordings --html test-results/ui-report.html --junit test-results/ui-junit.xml --sarif test-results/ui.sarif"`
   - `"test:ui:replay": "stateflow replay tests/ui/recordings"`
   - `"test:ui:graph": "stateflow graph tests/ui/app.ui --mermaid"`
5. Start the local app, validate `tests/ui/app.ui` (`npx stateflow validate tests/ui/app.ui`), run `npm run test:ui` AND `npm run test:ui:replay`, fix any broken selectors or real layout bugs found, and report the Mermaid state graph + exact pass/fail metrics.
```

---

## Mobile / Native Desktop Variant (Add-On Lines)

Replace steps 1 & 4 if targeting mobile or native desktop apps:

- **Android (`@spatial-check/driver-android`):** Install `npm install -D @spatial-check/stateflow @spatial-check/driver-android`, verify `adb devices` shows an emulator/device, set `base "<scheme>://"` in `tests/ui/app.ui`, and instantiate `createAndroidDriver({ packageName: "<com.your.app>" })` (Tier-1 bounds via UIAutomator2 out of the box; pass `tier2HookUrl` + `fetchHook` for Compose/View clip internals).
- **iOS (`@spatial-check/driver-ios`):** Install `npm install -D @spatial-check/stateflow @spatial-check/driver-ios`, verify Xcode Simulator + WebDriverAgent (`http://127.0.0.1:8100`), instantiate `createIosDriver({ bundleId: "<com.your.app>" })`, and optionally copy `node_modules/@spatial-check/driver-ios/swift/StateflowDebugBridge.swift` into your `#if DEBUG` target (`swiftHookUrl: "http://127.0.0.1:8101"`) for Tier-2 `UILabel` truncation & `clipsToBounds` checks.
- **Native Desktop (`@spatial-check/driver-desktop`):** Install `npm install -D @spatial-check/stateflow @spatial-check/driver-desktop` and instantiate `createDesktopDriver({ platform: "macos" | "windows", appName: "<AppName>", bridgeBin: "<ax-or-uia-bridge>" })`.
- **Playwright-Only (no `.ui` specs):** Install just `npm install -D @spatial-check/core playwright`, register `expect.extend(spatialMatchers)` from `@spatial-check/core/playwright`, and add `await expect(page).toPassSpatialAudit({ viewports: [1280, 768, 390] })` to existing Playwright tests.
