# PulseBoard: a React app under test

A small billing dashboard built with React 19 and Vite, tested with every part of spatial-check. It has the things that make real apps hard to test: loading, empty and error states, form validation, a multi-step wizard, native dialogs, a phone-only menu, and dark mode.

![PulseBoard overview with the Actions menu open](../../docs/images/react-app.png)

## Run it

From the repository root, after `npm install` and `npx playwright install chromium`:

```sh
npm --workspace examples/react-app test        # build, then run everything
npm --workspace examples/react-app run dev     # http://127.0.0.1:4173
```

With the dev server running, try the command line in a second terminal:

```sh
npm --workspace examples/react-app run test:ui         # run workspace.ui, write an HTML report
npm --workspace examples/react-app run test:ui:replay  # check the same states again, no browser
npm --workspace examples/react-app run test:ui:graph   # print the state diagram
```

Reports, screenshots and recordings go to `test-results/`.

## Specs

| Spec | Worth a look for |
|---|---|
| [workspace.ui](tests/ui/workspace.ui) | The basics: a page, a menu, a notification |
| [upgrade.ui](tests/ui/upgrade.ui) | A four-step wizard with a rejected and an accepted promo code |
| [team.ui](tests/ui/team.ui) | A form in a drawer with validation, and a confirmation dialog |
| [invoices.ui](tests/ui/invoices.ui) | Three entry states that seed a working, a failing and an empty backend |
| [settings.ui](tests/ui/settings.ui) | Radios, a switch, a checkbox and unsaved changes |
| [mobile-nav.ui](tests/ui/mobile-nav.ui) | A menu that exists only on phones, so the spec runs only at 390px |

They share rules through [common.ui](tests/ui/common.ui) and seed data with a [hook](tests/ui/workspace.hooks.mjs).

## Tests

| File | Does |
|---|---|
| [stateflow.test.mjs](tests/stateflow.test.mjs) | Runs every spec at every width, writes reports, and replays the recordings |
| [bugs.test.mjs](tests/bugs.test.mjs) | Turns on each bug below and checks that it is caught |
| [playwright-matchers.test.mjs](tests/playwright-matchers.test.mjs) | Uses `@spatial-check/core` alone, without specs |

They use Node's test runner to stay small. With Playwright Test the calls are the same.

## Break it

Add `?bug=` to the address to switch on a mistake that ships in real apps. The styles are in [bugs.css](src/bugs.css).

| Address | What breaks | Caught as |
|---|---|---|
| [`/?bug=mobile-overflow`](http://127.0.0.1:4173/?bug=mobile-overflow) | A desktop `min-width` on a phone | `HORIZONTAL_OVERFLOW` |
| [`/?bug=popover-clip`](http://127.0.0.1:4173/?bug=popover-clip) | The bar cuts off its own menu | `POPOVER_CLIP` |
| [`/?bug=card-overlap`](http://127.0.0.1:4173/?bug=card-overlap) | A card covers its neighbour | `UNINTENDED_OVERLAP` |
| [`/invoices?bug=text-spill`](http://127.0.0.1:4173/invoices?bug=text-spill) | An invoice number runs into the customer's name, on phones | `UNINTENDED_OVERLAP` |
| [`/invoices?bug=clipped-toolbar`](http://127.0.0.1:4173/invoices?bug=clipped-toolbar) | Filters are cut off instead of wrapping | `CONTAINER_CLIP` |
| [`/?bug=crushed-row`](http://127.0.0.1:4173/?bug=crushed-row) | Long text in fixed-height rows, on phones | `GRID_ROW_CRUSH` |
| [`/?bug=uneven-cards`](http://127.0.0.1:4173/?bug=uneven-cards) | One card grows taller than the rest | `PEER_ASYMMETRY` |
| [`/?bug=tiny-target`](http://127.0.0.1:4173/?bug=tiny-target) | An 18px button | `TARGET_TOO_SMALL` |
| [`/?bug=template-leak`](http://127.0.0.1:4173/?bug=template-leak) | `{{invoice.raw_id}}` on screen | `FORBIDDEN_TEXT` |
| [`/invoices?bug=layout-shift`](http://127.0.0.1:4173/invoices?bug=layout-shift) | A gap closes, but only after filtering | `GAP_COLLAPSE` |
| [`/?bug=broken-wizard`](http://127.0.0.1:4173/?bug=broken-wizard) | "Apply promo" does nothing | `SEMANTIC_MISSING` |
| [`/invoices?bug=stuck-loading`](http://127.0.0.1:4173/invoices?bug=stuck-loading) | Invoices never arrive | `SEMANTIC_MISSING` |
| [`/invoices?bug=missing-button`](http://127.0.0.1:4173/invoices?bug=missing-button) | "Send reminder" is gone | `ACTION_FAILED` |
