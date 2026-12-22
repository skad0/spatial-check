# @spatial-check/driver-desktop

Runs [Stateflow](https://www.npmjs.com/package/@spatial-check/stateflow) specs on native macOS and Windows apps, and converts accessibility trees for layout checks.

> **Experimental, and you supply a part.** Reading another app's accessibility tree needs a small native program, the *bridge*, which is not included. This package defines its protocol and does the rest. It is tested with recorded trees only.

For Electron and Tauri apps, use [`@spatial-check/driver-web`](https://www.npmjs.com/package/@spatial-check/driver-web) instead. It needs no bridge and checks more.

```sh
npm install -D @spatial-check/stateflow @spatial-check/driver-desktop
```

## Run a spec

```js
import { formatStateflowReport, parseStateflowFile, runStateflow } from '@spatial-check/stateflow';
import { createDesktopDriver } from '@spatial-check/driver-desktop';

const driver = createDesktopDriver({ appName: 'Notes', bridgeBin: './bin/ax-bridge' });
const result = await runStateflow(parseStateflowFile('notes.ui'), driver);
console.log(formatStateflowReport(result));
```

## The bridge

The driver runs `<bridgeBin> '<json>'` for each command and reads JSON from its output. With `execBridge: async (command) => result` you can handle commands in JavaScript instead. All coordinates are screen coordinates.

| `op` | Fields | Returns |
|---|---|---|
| `attach`, `detach` | `appName` | `{}` |
| `reset` | `appName`, `target?` | `{}` |
| `open` | `appName`, `url` | `{}` |
| `resize` | `appName`, `width`, `height` | `{}` |
| `dump` | `appName`, `width?` | The window as a tree of `AX…` (macOS) or UI Automation (Windows) properties |
| `press` | `appName`, `id`, `rect` | `{}` |
| `setValue` | `appName`, `id`, `value` | `{}` |
| `hover` | `appName`, `rect` | `{}` |
| `clickPoint` | `appName`, `x`, `y` | `{}` |
| `key` | `appName`, `key` | `{}` |
| `screenshot` | `appName`, `outPath` | `{}` |

## Check a tree you already have

```js
import { audit } from '@spatial-check/core';
import { macosAxToSpatial } from '@spatial-check/driver-desktop'; // or windowsUiaToSpatial

const { snapshot } = macosAxToSpatial(windowTree, { appName: 'Notes' });
const report = audit([snapshot], { minTargetPx: 24 });
```

Only bounding boxes are available, so `CONTAINER_CLIP`, `GRID_ROW_CRUSH`, `TEXT_OCCLUDED`, `BROKEN_WORD` and `SECTION_COLLAPSE` are skipped. `PEER_ASYMMETRY` compares only elements to which the bridge gives the same `peerGroup`.

## Options

| `createDesktopDriver` option | Default | |
|---|---|---|
| `appName` | | The app to control |
| `platform` | this machine | `'macos'` or `'windows'` |
| `bridgeBin` / `execBridge` | | One is required |
| `height` | `800` | Window height |
| `actionTimeoutMs` | `10000` | How long an action waits for its target |

[MIT](https://github.com/skad0/spatial-check/blob/main/LICENSE)
