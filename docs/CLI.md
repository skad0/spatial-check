# Command line

`spatial-check` audits pages. `stateflow` runs `.ui` specs. Both share their report formats and exit codes.

| Exit code | Meaning |
|---|---|
| `0` | No problems |
| `1` | Findings that are errors, failed assertions or failed actions |
| `2` | The command could not run: unknown flag, bad value, unreadable file, invalid spec |

Misspelled flags and rule names are errors, so a typo cannot turn a check off.

## `spatial-check`

```sh
npx spatial-check audit http://localhost:3000 --viewports 1280,390 --min-target 24
```

| Command | Does |
|---|---|
| `audit <url>` | Check a page at each viewport |
| `capture <url>` | Save the page's geometry as JSON |
| `diff <before.json> <after.json>` | Compare two captures |
| `record <url>` | Save a [recording](#recordings) |
| `replay <dir>` | Check a recording again, without a browser |
| `mcp` | Start an [MCP server](#mcp-servers) |

| Flag | Commands | Default | |
|---|---|---|---|
| `--viewports <w,w>` | audit, capture, record | `1280,390` | Widths to check |
| `--height <px>` | audit, capture, record | `900` | Viewport height |
| `--wait-for <selector>` | audit, capture, record | | Wait until this element is visible |
| `--ignore <selector>` | audit, capture, record | | Skip matching elements and their contents. Repeatable |
| `--id-attributes <a,b>` | audit, capture, record | `data-testid,id` | Attributes that [name elements](API.md#naming-elements) in findings, most preferred first |
| `--min-target <px>` | audit | off | Report smaller controls |
| `--forbidden <regex>` | audit | | Report text that matches. Repeatable |
| `--fail-on <kinds>` | audit, diff | all | Comma-separated [rules](RULES.md) that cause exit code `1` |
| `--out <path>` | capture, record | stdout | File for `capture`, required directory for `record` |
| `--name <name>` | record | `recorded-page` | Name stored in the recording |

## `stateflow`

```sh
npx stateflow run app.ui --base-url http://localhost:3000 --html report.html
```

| Command | Does |
|---|---|
| `run <spec.ui>` | Run a spec in Chromium or an Electron/Tauri app |
| `validate <spec.ui>` | Check syntax and find unreachable states |
| `graph <spec.ui>` | Print the state graph |
| `replay <dir>` | Check a recording again, without a browser |
| `mcp` | Start an [MCP server](#mcp-servers) |

**Choosing what to run** (`run` and `graph`)

| Flag | Default | |
|---|---|---|
| `--strategy <name>` | `smart` | `smart` uses every transition with few restarts. `all-paths` tries every route without loops, up to 200. `explicit` runs the spec's `flow` blocks. `fuzz` walks at random |
| `--flow <name>` | | Run one `flow` |
| `--fuzz <steps>` | | Random walk of this many steps. A failure is reduced to the shortest route that reproduces it |
| `--seed <n>` | `42` | Repeat a particular random walk |
| `--expand-aliases` | off | Test `click` and `tap` in `click\|tap` as separate transitions |

**Running** (`run`)

| Flag | Default | |
|---|---|---|
| `--base-url <url>` | from the spec | Replaces `base` |
| `--hooks <file.mjs>` | | Functions the spec calls with `do name()` |
| `--cdp <url>` | | Attach to a running Electron or Tauri app |
| `--action-timeout <ms>` | `10000` | How long to wait for an action's target |
| `--assert-timeout <ms>` | `3000` | How long `see` and `not see` may take to become true |
| `--id-attributes <a,b>` | `data-testid,id` | Attributes that [name elements](API.md#naming-elements) in layout findings, most preferred first |
| `--screenshots` | on failure | Take one in every state |
| `--screenshot-dir <dir>` | current directory | Where to put them |
| `--record <dir>` | | Save a [recording](#recordings) |

**Printing** (`graph`): `--mermaid` (default) for a diagram, `--ir` for the parsed spec as JSON, `--plan` for the runs a strategy produces.

## Reports

`audit`, `diff`, `run` and `replay` print a readable summary. These flags change or add to it, and can be combined:

| Flag | Output |
|---|---|
| `--json` | Everything, as JSON on stdout |
| `--compact` | One line of JSON with the first findings, for coding agents |
| `--html <file>` | A self-contained page with outlines of the layout, or each state with its screenshot |
| `--junit <file>` | JUnit XML, which most CI systems display |
| `--sarif <file>` | SARIF 2.1.0. GitHub shows Stateflow findings on the line of the `.ui` file |

`validate` accepts `--json`, and `record` prints its summary as JSON with `--json`.

## Recordings

A recording holds the measured geometry of each state and the rules that applied. Replaying it gives the same verdict in milliseconds, without a browser or your app. Use it to re-check a CI failure on your machine or to try a new version of spatial-check on known layouts.

It cannot notice changes in your app: it re-checks what was recorded. Recordings contain visible page text, so treat them like screenshots of the same pages.

## In CI

```yaml
- run: npx playwright install --with-deps chromium
- run: npx stateflow run tests/ui/app.ui --html report.html --junit junit.xml --sarif results.sarif --screenshot-dir screenshots
- uses: actions/upload-artifact@v7
  if: always()
  with:
    name: ui-report
    path: |
      report.html
      screenshots
- uses: github/codeql-action/upload-sarif@v4
  if: always()
  with:
    sarif_file: results.sarif
```

Uploading SARIF needs the `security-events: write` permission.

## MCP servers

Both tools can act as [MCP](https://modelcontextprotocol.io) servers, so a coding agent can check a page after changing it:

```json
{
  "mcpServers": {
    "stateflow": { "command": "npx", "args": ["-y", "@spatial-check/stateflow", "mcp"] },
    "spatial-check": { "command": "npx", "args": ["-y", "@spatial-check/core", "mcp"] }
  }
}
```

| Tool | Does |
|---|---|
| `spatial_audit` | Audit a URL |
| `spatial_diff` | Compare two captures, or a page before and after clicking a selector |
| `stateflow_validate` | Check a spec, from a file or inline |
| `stateflow_graph` | Return the graph as Mermaid, JSON or a plan |
| `stateflow_run` | Run a spec |

`stateflow_run` cannot load hooks, so specs that use `do` must run from the command line.

`npx @spatial-check/stateflow mcp` needs `@spatial-check/driver-web` and `playwright` installed in the project to run specs. The servers open any URL and write to any path the agent gives them; run them only where you would let the agent do that itself.
