# spatial-check & Stateflow

[![CI](https://github.com/skad0/spatial-check/actions/workflows/ci.yml/badge.svg)](https://github.com/skad0/spatial-check/actions/workflows/ci.yml)
[![npm](https://img.shields.io/npm/v/@spatial-check/core)](https://www.npmjs.com/package/@spatial-check/core)
[![crates.io](https://img.shields.io/crates/v/spatial-check)](https://crates.io/crates/spatial-check)

Find broken layouts by measuring them. spatial-check reads the position and size of every element on a page and reports what is wrong: content past the edge of a phone screen, a menu cut off by its container, two cards on top of each other. There are no baseline images to approve, and nothing fails because a pixel was rendered differently.

Stateflow builds on it. You describe your app's states in a short `.ui` file, and it visits all of them at every screen size and checks each one.

![The example app's report: an open menu cut off by the top bar](docs/images/stateflow-html-report.png)

## Try it

Audit any URL, with no setup in your project:

```sh
npm install -D @spatial-check/core playwright
npx playwright install chromium
npx spatial-check audit http://localhost:3000 --viewports 1280,768,390 --html report.html
```

The command exits with `1` when it finds a problem, so it works as a CI step.

### In Playwright tests

```ts
import { test, expect } from '@playwright/test';
import { spatialMatchers } from '@spatial-check/core/playwright';

expect.extend(spatialMatchers);

test('checkout fits every screen', async ({ page }) => {
  await page.goto('http://localhost:3000/checkout');
  await expect(page).toPassSpatialAudit({ viewports: [1280, 768, 390], minTargetPx: 24 });
});
```

### For whole flows

```sh
npm install -D @spatial-check/stateflow @spatial-check/driver-web playwright
```

```text
app Checkout @ 1280, 390
base "http://localhost:3000"

always:
  layout: strict
  tap >= 24px

state Cart (open "/cart"):
  see heading "Your cart", button "Check out"
  -> click "Check out" => Payment

state Payment:
  see dialog "Payment", textbox "Card number"
  -> press Escape | click outside => Cart
```

```sh
npx stateflow run checkout.ui --html report.html
```

Stateflow plans the shortest run that uses every transition, repeats it at each width, and reports missing elements, failed clicks and layout defects together.

## What it catches

| | Examples |
|---|---|
| **Layout, in one state** | Horizontal overflow, overlapping elements, clipped content, clipped menus and dialogs, text hidden behind other elements, broken words, empty sections, crushed grid rows, uneven cards, tiny tap targets, leaked `{{template}}` text |
| **Layout, between states** | Gaps that collapse, elements that lose alignment, new overlap or overflow after an action |
| **Behaviour** (Stateflow) | Expected text or controls missing, forbidden text visible, actions that cannot be performed |

[Rules](docs/RULES.md) explains each check, its thresholds, and what it deliberately ignores.

### What it does not catch

- **Colour, contrast, fonts and images.** It measures boxes, not pixels. Pair it with [axe-core](https://github.com/dequelabs/axe-core) for contrast.
- **Elements placed on top of others with `position: absolute` or `fixed`.** Badges, overlays and menus are assumed to be intended.
- **Anything inside `<canvas>`, WebGL or a cross-origin iframe.** You can [supply your own geometry](examples/origami-adapter.mjs) for a canvas.

## Packages

| Package | Use it for |
|---|---|
| [`@spatial-check/core`](packages/spatial-check/README.md) | Audits and before/after comparisons: CLI, Playwright matchers, JS API |
| [`@spatial-check/stateflow`](packages/stateflow/README.md) | `.ui` specs: parser, planner, runner, CLI |
| [`@spatial-check/driver-web`](packages/drivers/driver-web/README.md) | Running specs on the web, Electron and Tauri |
| [`@spatial-check/driver-android`](packages/drivers/driver-android/README.md), [`driver-ios`](packages/drivers/driver-ios/README.md), [`driver-desktop`](packages/drivers/driver-desktop/README.md) | Running specs on native apps. **Experimental:** tested with recorded UI trees, not in CI on real devices |
| [`spatial-check`](https://crates.io/crates/spatial-check) (Rust) | The same engine as a crate, a binary and the WASM build |

## Documentation

**Using it**
- [Rules](docs/RULES.md): every check, with thresholds and how to silence one
- [`.ui` language](docs/SPEC_LANGUAGE.md): the spec syntax
- [CLI](docs/CLI.md): commands, flags, report formats, CI recipes, MCP servers for coding agents
- [API](docs/API.md): JavaScript and Rust
- [Troubleshooting](docs/TROUBLESHOOTING.md): false alarms, flaky runs, logins, speed

**Examples**
- [React app](examples/react-app/README.md): a dashboard with six specs and thirteen bugs you can switch on
- [More examples](examples/README.md): small HTML scenes, Appium, custom geometry
- [Prompt for coding agents](docs/AGENT_SETUP_PROMPT.md): have an agent set this up in your repository

**Contributing**
- [Architecture](DESIGN_SPEC.md) and [data formats](INTERFACE.md)
- [Workflow](WORKFLOW.md), [decisions](docs/decisions/DECISIONS.md) and [releasing](RELEASING.md)
- [Changelog](CHANGELOG.md)

## Development

Needs Node 20 or later and a stable Rust toolchain with the `wasm32-unknown-unknown` target.

```sh
npm install
npx playwright install chromium
cargo build --release --bin spatial-check-core   # the parity tests run this binary
npm run build:wasm
npm test                                         # unit, parity and driver tests
npm run test:e2e                                 # real Chromium
npm --workspace examples/react-app test
cargo test
```

[MIT](LICENSE)
