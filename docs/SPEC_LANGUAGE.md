# The `.ui` language

A `.ui` file lists the states of an app, what should be true in each, and the actions that lead from one to another. Stateflow turns that into test runs.

```text
app Checkout @ 1280, 390
base "http://localhost:3000"

always:
  layout: strict
  tap >= 24px

state Cart (open "/cart"):
  see heading "Your cart", button "Check out"
  not see "Something went wrong"
  -> click "Actions"   => MenuOpen
  -> fill "Promo code" = "SAVE20" then click "Apply" => Discounted

state MenuOpen:
  see menu ["Edit", "Empty cart"]
  keep: alignment, gaps
  -> press Escape | click outside => Cart

state Discounted:
  see "20% discount applied"
  capture screenshot

flow promo:
  Cart -> Discounted
```

Indentation groups lines under a block. `#` starts a comment. Strings use double or single quotes.

## File header

| Line | Meaning |
|---|---|
| `app Name @ 1280, 390` | Name, and the widths to test. Default widths: `1280, 390`. On web and desktop the whole plan runs once per width |
| `base "https://…"` | Prefix for relative `open` paths. A deep-link prefix such as `shop://` on mobile |
| `import "./common.ui"` | Use another file's aliases, setups and `always` rules. A `layout:` line here overrides the imported one. States are not imported |

## States

```text
state Name (open "/path"):
```

The part in parentheses makes this an entry state: somewhere a run can start. Longer entries go on their own line, `entry: do signIn() then open "/"`. If no state has an entry, the first one is used.

A state contains any of these:

| Line | Meaning |
|---|---|
| `see …` / `not see …` | What must, or must not, be visible |
| `-> action => State` | A transition |
| `keep: alignment, gaps` | What must not get worse compared with the previous state |
| `layout:`, `tap >=` | Replaces the `always` rule for this state |
| `forbid` | Adds to what `always` forbids |
| `capture screenshot` | Take one here even when everything passes |

## What to see

`see` takes a comma-separated list of targets, and actions take one:

| Target | Matches |
|---|---|
| `"Order total"` | Visible text, ignoring case. Part of a text is enough |
| `button "Pay"` | An element with this ARIA role and accessible name |
| `menu ["Edit", "Delete"]` | A container with this role that holds every item |
| `outside` | A point outside any menu or dialog, for `click` and `tap` |

On native platforms an action can also name an element by its identifier, such as an Android resource id. `see` cannot, because an identifier is not visible.

Roles include `alert`, `button`, `checkbox`, `combobox`, `dialog`, `heading`, `link`, `list`, `menu`, `menuitem`, `progressbar`, `radio`, `status`, `switch`, `tab`, `table`, `textbox` and other ARIA roles. Native HTML has them implicitly: `<select>` is a `combobox`, `<input type="checkbox">` a `checkbox`. `textbox` also matches search and number inputs.

Assertions are retried until they hold, for 3 seconds by default. Unknown roles and unquoted text are errors, because a misspelled `not see` would otherwise always pass.

## Actions

| Action | Example |
|---|---|
| Click or tap | `click "Save"`, `double-click "Row"`, `tap "Save"` |
| Type | `fill "Email" = "a@b.co"`, `clear "Email"` |
| Choose | `select "Country" = "Canada"` |
| Keyboard | `press Escape`, `press "Meta+K"` |
| Pointer | `hover "Info"`, `swipe left on "Carousel"` |
| Scroll | `scroll down`, `scroll to "Footer"` |
| Wait | `wait "Ready"`, `wait 300ms`, `wait 2s` |
| Navigate | `open "/settings"` |

Chain steps with `then`:

```text
-> fill "Email" = "a@b.co" then click "Send" => Sent
```

`click` becomes a tap on Android and iOS, and `tap` a click where there is no touch.

An action that cannot be performed within 10 seconds fails its target state as `ACTION_FAILED`. Transitions that do not depend on it are still tested.

| Driver | Verbs it does not support |
|---|---|
| Web | none |
| Android | `select`; `hover` does nothing |
| iOS | `select`, `clear`; `hover` does nothing |
| Desktop | `double-click`, `clear`, `select`, `swipe`, `scroll` |

## Several ways to do one thing

A spaced `|` makes separate transitions, so each way is tested:

```text
-> press Escape | click outside | click "Cancel" => Cart
```

`click|tap "Save"` without spaces is one transition that uses whichever the platform supports. `open`, `press`, `wait`, `swipe` and `scroll` cannot be combined this way.

An alias names either form:

```text
alias dismiss = press Escape | click outside
alias confirm = click | press Enter

-> dismiss          => Cart
-> confirm "Apply"  => Discounted
```

## Layout rules

Under `always:` they apply everywhere; in a state, only there. Without any, all layout rules are on.

| Line | Meaning |
|---|---|
| `layout: strict` | All of the rules below |
| `layout: no-overflow, no-overlap` | Only these. The names are `no-overflow`, `no-overlap`, `no-clip`, `no-popover-clip`, `symmetric-peers`, `no-grid-crush`, `no-hidden-text`, `no-broken-words` and `no-collapsed-sections`. The last two only warn |
| `layout: none` | None |
| `tap >= 24px` | Smallest allowed control |
| `forbid /undefined\|NaN/`, `forbid "TODO"` | Text that must not be visible, as a pattern or literally |

`keep:` compares a state with the one before it. It takes `alignment`, `gaps`, `overlap`, `clip`, `overflow`, `peers`, `grid`, `sections` or `all`. Use it where the page should stay put, such as when a menu opens over it.

[Rules](RULES.md) describes each check. Drivers that only know bounding boxes skip `no-clip`, `no-grid-crush`, `no-hidden-text`, `no-broken-words` and `no-collapsed-sections`, and the report says so.

## Setups and hooks

A setup is a named list of steps:

```text
setup SignedIn:
  do signIn(role: "admin")
  open "/"

state Home:
  entry: use SignedIn
```

### Hooks

`do name(key: value)` calls a JavaScript function, for anything the language does not cover: seeding data, signing in, calling an API.

```js
// app.hooks.mjs, passed with --hooks app.hooks.mjs
export default {
  async signIn({ role }, { driver }) {
    await driver.page.evaluate((r) => localStorage.setItem('role', r), role);
  },
};
```

The app is already open when an entry's hooks run, so storage belongs to the right site. An `open` after the hook loads the page again with the new data.

## Flows

A flow is a fixed route, for `--strategy explicit` or `--flow promo`:

```text
flow promo:
  Cart -> Discounted
```

The `explicit` strategy needs at least one flow. Other strategies ignore flows and work out their own routes.
