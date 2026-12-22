# Troubleshooting

## It reports something that looks fine

Open the `--html` report: it outlines the element. If the design is intentional, [silence it](RULES.md#silencing-a-finding), as narrowly as you can. If it is a common pattern, please [report it](https://github.com/skad0/spatial-check/issues); false alarms are bugs.

When adding checks to an existing site, start with the rules that are rarely debatable and widen later:

```sh
npx spatial-check audit http://localhost:3000 --fail-on HORIZONTAL_OVERFLOW,POPOVER_CLIP
```

## It misses something I can see

Check the [list of limits](../README.md#what-it-does-not-catch). The usual causes are that the elements have different parents, are absolutely positioned, or carry a role the page does not declare. A `<div>` acting as a menu is only treated as one with `role="menu"` or `data-spatial-popover`.

## `see` fails but the element is there

- **Wrong role.** `see button "Save"` does not match a link. `npx stateflow run … --json` shows what was expected; the browser's accessibility panel shows the element's real role and name.
- **No accessible name.** `textbox "Email"` needs a `<label>`, `aria-label` or `aria-labelledby`. Placeholders are used last.
- **It takes longer than 3 seconds.** Raise `--assert-timeout`, or wait explicitly: `-> click "Export" then wait "Export ready" => Exported`.
- **It only exists at another width.** The whole spec runs at every width. Put phone-only states in their own spec with `@ 390`, as in [mobile-nav.ui](../examples/react-app/tests/ui/mobile-nav.ui).

## `not see` passes too early

`not see` holds as soon as the text is absent, which may be before it appears. Assert something that marks the end of the update first: `see "Saved"`, then `not see "Error"`.

## An action fails with `ACTION_FAILED`

The target was not found, or stayed disabled or covered, for 10 seconds. `click "Save"` takes the first match by role (button, menu item, link, tab) and then by text, and matches part of a name. Be specific when names overlap: `click button "Save changes"`.

## It passes on my machine and fails in CI

Usually fonts. `system-ui` is a wider font on Linux than on macOS, so text that just fits on your screen can overflow in CI. That is a real defect: some of your users have that font too. Leave room for wider text, let it shrink or wrap, or load a web font so everyone gets the same one.

## Results differ between runs

- **Data.** Seed it in a [hook](SPEC_LANGUAGE.md#hooks) so every run starts the same.
- **JavaScript animations.** CSS and Web Animations are waited for; values changed on every frame from JavaScript are not. Turn them off under `prefers-reduced-motion` and pass `launchOptions` or your own `page` with reduced motion.
- **Leftover state.** The web driver starts each run without cookies or storage when it launches the browser. If you pass your own `page`, the session is kept; use `createWebDriver({ page, isolate: true })` to clear it.

## The app needs a login

Pass a page that is already signed in:

```js
const context = await browser.newContext({ storageState: 'auth.json' });
const driver = createWebDriver({ page: await context.newPage() });
```

Or sign in from a hook, which can use `driver.page`.

## It is slow

Measuring takes longer than checking. On an Apple Silicon laptop, one viewport of a small page takes about 33 ms, nearly all of it waiting two frames for the layout to settle; the audit itself takes under 1 ms. A page with 20,000 elements takes about 1.3 s to measure and 0.1 s to audit.

For Stateflow, time grows with transitions × viewports. To shorten a run:

- Split a large spec by feature and run the files in parallel.
- Use two widths in pull requests and all of them nightly.
- Use `--strategy explicit` with a short `flow` for a smoke test.
- Pass one shared browser's `page` to each driver instead of launching a browser per spec.

## `Playwright is required for live browser audits`

Install it in the same project: `npm install -D playwright && npx playwright install chromium`. If Playwright's own Chromium is not installed, an installed Chrome is used; set `CHROME_PATH` if it is in an unusual place.
