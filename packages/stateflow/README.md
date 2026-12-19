# `@spatial-check/stateflow`

Declarative `.ui` Stateflow DSL, canonical JSON `StateGraphIR`, Mermaid exporter, 4 graph test planners (`smart`, `all-paths`, `explicit`, seeded `fuzz` + trace shrinking), capability-tiered `AppDriver` runner, CLI, and stdio MCP server.

## Install

```sh
# Web / Electron / Tauri
npm install -D @spatial-check/stateflow @spatial-check/driver-web playwright
npx playwright install chromium
```

For native platforms, swap `@spatial-check/driver-web` for `@spatial-check/driver-android`, `@spatial-check/driver-ios`, or `@spatial-check/driver-desktop`.

## Usage

```sh
npx stateflow validate tests/ui/app.ui
npx stateflow graph tests/ui/app.ui --mermaid
npx stateflow run tests/ui/app.ui --base-url http://127.0.0.1:3000 --compact
npx stateflow run tests/ui/app.ui --record ./rec
npx stateflow replay ./rec
npx stateflow mcp
```

### Programmatic API
```js
import { parseStateflowFile, exportMermaid, runStateflow } from '@spatial-check/stateflow';
import { createWebDriver } from '@spatial-check/driver-web';

const ir = parseStateflowFile('tests/ui/app.ui');
const driver = createWebDriver();
const result = await runStateflow(ir, driver, { strategy: 'smart' });
```

Full `.ui` language reference & docs: [github.com/skad0/spatial-check](https://github.com/skad0/spatial-check#readme).
