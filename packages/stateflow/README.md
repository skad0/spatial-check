# @spatial-check/stateflow

Describe your app's states in a short text file. Stateflow visits all of them at every screen size and checks each one: is everything there, does every action work, is the layout intact?

```sh
npm install -D @spatial-check/stateflow @spatial-check/driver-web playwright
npx playwright install chromium
```

## Write a spec

```text
app Dashboard @ 1280, 390
base "http://localhost:3000"

always:
  layout: strict
  tap >= 24px

state Overview (open "/"):
  see heading "Dashboard", button "Export"
  -> click "Export" => ExportDialog

state ExportDialog:
  see dialog "Export report", button "Download"
  keep: alignment, gaps
  -> press Escape | click "Cancel" => Overview
```

## Run it

```sh
npx stateflow validate dashboard.ui              # check the spec, no browser
npx stateflow run dashboard.ui --html report.html
npx stateflow graph dashboard.ui                 # Mermaid diagram
```

Stateflow plans the shortest run that uses every transition, including both ways to close the dialog, and repeats it at each width.

![Report: an open menu cut off by the top bar](https://raw.githubusercontent.com/skad0/spatial-check/main/docs/images/stateflow-html-report.png)

## From code

```js
import { parseStateflowFile, runStateflow } from '@spatial-check/stateflow';
import { createWebDriver } from '@spatial-check/driver-web';

const result = await runStateflow(parseStateflowFile('dashboard.ui'), createWebDriver());
if (!result.ok) process.exitCode = 1;
```

## Drivers

| Platform | Package |
|---|---|
| Web, Electron, Tauri | [`@spatial-check/driver-web`](https://www.npmjs.com/package/@spatial-check/driver-web) |
| Android, iOS, macOS, Windows (experimental) | [`driver-android`](https://www.npmjs.com/package/@spatial-check/driver-android), [`driver-ios`](https://www.npmjs.com/package/@spatial-check/driver-ios), [`driver-desktop`](https://www.npmjs.com/package/@spatial-check/driver-desktop) |

The command line uses the web driver. The others run from code, and you can [write your own](https://github.com/skad0/spatial-check/blob/main/docs/API.md#writing-a-driver).

## More

- [The `.ui` language](https://github.com/skad0/spatial-check/blob/main/docs/SPEC_LANGUAGE.md)
- [CLI](https://github.com/skad0/spatial-check/blob/main/docs/CLI.md), [API](https://github.com/skad0/spatial-check/blob/main/docs/API.md) and [troubleshooting](https://github.com/skad0/spatial-check/blob/main/docs/TROUBLESHOOTING.md)
- [Example React app](https://github.com/skad0/spatial-check/blob/main/examples/react-app/README.md) with six specs

[MIT](https://github.com/skad0/spatial-check/blob/main/LICENSE)
