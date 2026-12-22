# Set it up with a coding agent

Paste this into your coding agent, in the repository of the app you want to test:

```text
Set up UI testing for this app with @spatial-check/stateflow.

1. Install: npm install -D @spatial-check/stateflow @spatial-check/driver-web playwright
   then: npx playwright install chromium
2. Read the spec language first:
   https://github.com/skad0/spatial-check/blob/main/docs/SPEC_LANGUAGE.md
3. Find out how the app starts and at which address. Look at its main pages, menus, dialogs and forms.
4. Write tests/ui/app.ui with 4 to 8 states that matter to users, at widths 1280 and 390:
   - Start with `always:` containing `layout: strict`, `tap >= 24px` and `forbid /\{\{|undefined|NaN/`.
   - Describe each state with `see` and roles, such as `see dialog "Invite"`.
   - Include each way to close a menu or dialog: `-> press Escape | click outside => Home`.
   - Put data seeding or login in tests/ui/app.hooks.mjs and call it with `do name()`.
5. Run `npx stateflow validate tests/ui/app.ui`, start the app, then run
   `npx stateflow run tests/ui/app.ui --html test-results/ui.html --screenshot-dir test-results`.
   Add `--hooks tests/ui/app.hooks.mjs` if you wrote hooks.
6. For each failure, decide whether the spec or the app is wrong. Fix the spec if it describes the app
   incorrectly. If the app has a real defect, tell me about it; do not hide it by loosening the spec.
7. Add a "test:ui" script to package.json and add test-results to .gitignore.

Finish with the states you covered, the defects you found, and anything you could not test.
```

To let the agent check its own changes later, also add the [MCP servers](CLI.md#mcp-servers).

For only a layout check in existing Playwright tests, use this instead:

```text
Add layout checks to our Playwright tests with @spatial-check/core.

1. Install: npm install -D @spatial-check/core
2. In the shared test setup, call expect.extend(spatialMatchers), imported from
   '@spatial-check/core/playwright'.
3. In one test per main page, after it has loaded, add:
   await expect(page).toPassSpatialAudit({ viewports: [1280, 768, 390], minTargetPx: 24 });
4. Run the tests. List each finding and whether it is a real defect. Fix real defects only if I ask.
```
