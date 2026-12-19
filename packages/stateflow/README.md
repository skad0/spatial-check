# `@spatial-check/stateflow`

**Declarative `.ui` state-based UI testing, automatic graph test generation, and dual fast visual/semantic verification.**

Write a human- and agent-readable `.ui` state graph once—Stateflow validates it, exports Mermaid diagrams, auto-generates minimal-reset test paths (`smart`, `all-paths`, `explicit`, or seeded `fuzz` with trace shrinking), and checks every reached state with **`@spatial-check/core` geometry audits + semantic visibility assertions + transition diffs + failure-only screenshots**.

## Use Standalone or With Platform Drivers

- **Use standalone (no browser or driver needed):**
  - Validate `.ui` specs (`npx stateflow validate`)
  - Generate Mermaid state diagrams & JSON `StateGraphIR` (`npx stateflow graph --mermaid|--ir|--plan`)
  - Replay saved SHA-256 recordings offline in CI (`npx stateflow replay ./rec`)
  - Run specs against your own custom `AppDriver` implementation
- **Pair with a platform driver to execute against real apps:**
  - **Web / Electron / Tauri:** [`@spatial-check/driver-web`](https://www.npmjs.com/package/@spatial-check/driver-web) *(auto-loaded by `npx stateflow run`)*
  - **Android:** [`@spatial-check/driver-android`](https://www.npmjs.com/package/@spatial-check/driver-android)
  - **iOS:** [`@spatial-check/driver-ios`](https://www.npmjs.com/package/@spatial-check/driver-ios)
  - **Native macOS / Windows:** [`@spatial-check/driver-desktop`](https://www.npmjs.com/package/@spatial-check/driver-desktop)
- **Want only direct layout audits without `.ui` specs?** Use [`@spatial-check/core`](https://www.npmjs.com/package/@spatial-check/core) directly.

## Install

```sh
# Web / Electron / Tauri (CLI + Playwright driver)
npm install -D @spatial-check/stateflow @spatial-check/driver-web playwright
npx playwright install chromium

# Standalone (spec validation, Mermaid export, planning, offline replay, or custom drivers)
npm install -D @spatial-check/stateflow
```

## Example `.ui` Spec

```text
app Dashboard @ 1280, 768, 390
base "http://127.0.0.1:3000"
always: layout: strict, tap >= 24px

state Overview (open "/dashboard.html"):
  see heading "Workspace Dashboard", button "Export CSV"
  -> click|tap "Export CSV" => ExportModal

state ExportModal:
  see dialog "Export report", button "Download"
  keep: alignment, gaps
  capture screenshot
  -> press Escape | click|tap "Cancel" => Overview

flow export_smoke:
  Overview -> ExportModal -> Overview
```

- `click|tap` automatically maps to `click` on Web/Desktop and `tap` on Android/iOS.
- Spaced `|` (`press Escape | click|tap "Cancel"`) splits into multiple transitions so `smart` planning exercises every input path.
- `keep: alignment, gaps` runs `@spatial-check/core` `diff()` against the previous state.

## CLI Usage

```sh
# Validate spec syntax & state reachability (no driver needed)
npx stateflow validate tests/ui/dashboard.ui

# Export Mermaid diagram, canonical IR, or generated test plan (no driver needed)
npx stateflow graph tests/ui/dashboard.ui --mermaid
npx stateflow graph tests/ui/dashboard.ui --plan --strategy smart

# Run against a live Web app or Electron/Tauri CDP port (requires @spatial-check/driver-web)
npx stateflow run tests/ui/dashboard.ui --base-url http://127.0.0.1:3000 --compact
npx stateflow run tests/ui/dashboard.ui --cdp http://127.0.0.1:9222 --compact
npx stateflow run tests/ui/dashboard.ui --strategy explicit --flow export_smoke
npx stateflow run tests/ui/dashboard.ui --fuzz 25 --seed 42

# Run with CI reporters (self-contained HTML, JUnit XML, GitHub SARIF 2.1.0)
npx stateflow run tests/ui/dashboard.ui --base-url http://127.0.0.1:3000 --html report.html --junit junit.xml --sarif results.sarif

# Record & replay SHA-256 geometry bundles offline (no browser, <200ms)
npx stateflow run tests/ui/dashboard.ui --record ./rec
npx stateflow replay ./rec --html replay.html --junit replay.xml --sarif replay.sarif
```

Upload `.ui`-line SARIF 2.1.0 annotations to GitHub Code Scanning:
```yaml
- run: npx stateflow run tests/ui/dashboard.ui --sarif results.sarif
- uses: github/codeql-action/upload-sarif@v3
  if: always()
  with:
    sarif_file: results.sarif
```

![Stateflow HTML visual report showing state coverage, step timeline, POPOVER_CLIP findings, and embedded failure screenshot](https://raw.githubusercontent.com/skad0/spatial-check/main/docs/images/stateflow-html-report.png)

## Programmatic Usage

```js
import { parseStateflowFile, exportMermaid, runStateflow } from '@spatial-check/stateflow';
import { createWebDriver } from '@spatial-check/driver-web'; // or driver-android / driver-ios / driver-desktop

const ir = parseStateflowFile('tests/ui/dashboard.ui');
console.log(exportMermaid(ir));

const driver = createWebDriver();
const result = await runStateflow(ir, driver, {
  strategy: 'smart',       // 'smart' | 'all-paths' | 'explicit' | 'fuzz'
  recordDir: './rec',      // optional SHA-256 offline recording
  hooks: { /* do fn() */ },
});
if (!result.ok) process.exit(1);
```

## Stdio MCP Server (AI Coding Agents)

Exposes `stateflow_validate`, `stateflow_graph`, and `stateflow_run`:
```json
{
  "mcpServers": {
    "stateflow": {
      "command": "npx",
      "args": ["-y", "@spatial-check/stateflow", "mcp"]
    }
  }
}
```

## Subpath Exports

| Import | Contents |
|---|---|
| `@spatial-check/stateflow` | Full API (`parseStateflow`, `parseStateflowFile`, `exportMermaid`, `planExecution`, `runStateflow`, `formatStateflowReport`, `formatStateflowCompact`, `formatStateflowHtmlReport`, `formatStateflowJunitXml`, `formatStateflowSarif`, CLI, MCP) |
| `@spatial-check/stateflow/parser` | `.ui` DSL parser, `validateStateGraph`, `StateflowSyntaxError` |
| `@spatial-check/stateflow/mermaid` | `exportMermaid` (`stateDiagram-v2`) |
| `@spatial-check/stateflow/planner` | `planSmart`, `planAllPaths`, `planExplicit`, `planFuzz`, `shrinkTrace` |
| `@spatial-check/stateflow/driver` | `TIER1_AUDIT_RULES`, `TIER2_AUDIT_RULES`, `filterRulesByCapabilities`, `resolveVerbForDriver` |
| `@spatial-check/stateflow/runner` | `runStateflow`, `formatStateflowReport`, `formatStateflowCompact` |
| `@spatial-check/stateflow/mcp` | `createStateflowMcpHandler`, `startStateflowMcpServer`, `STATEFLOW_MCP_TOOLS` |

Full `.ui` language reference: [docs/SPEC_LANGUAGE.md](https://github.com/skad0/spatial-check/blob/main/docs/SPEC_LANGUAGE.md).
