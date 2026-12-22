# Rules

`audit()` looks at one state of the page. `diff()` compares two states and reports only what got worse. A finding is an error, which makes the command exit with `1`, unless you [make it a warning](#severity) or the rule is one by default.

Sizes are CSS pixels. Thresholds are options with the names shown; the defaults suit most sites.

## Audit rules

| Rule | Reports | Threshold |
|---|---|---|
| `HORIZONTAL_OVERFLOW` | An element extends past the left or right edge of the viewport | `tolerancePx` 2 |
| `UNINTENDED_OVERLAP` | Two siblings cover each other, or content [spills out of its container](#spilled-content) onto other content | `overlapFloorPx` 2, on both axes |
| `CONTAINER_CLIP` | `overflow: hidden` or `clip` cuts off content | `clipTolPx` 2 |
| `POPOVER_CLIP` | An open menu, dialog, listbox or tooltip is cut off by the viewport or an ancestor | `clipTolPx` 2 |
| `GRID_ROW_CRUSH` | A grid item is taller than its fixed-height row | `noiseFloorPx` 3 |
| `PEER_ASYMMETRY` | Similar items in one row differ in height | `peerAsymmetryPx` 8 |
| `TARGET_TOO_SMALL` | A control is smaller than the minimum on either side | off until you set `minTargetPx` |
| `TEXT_OCCLUDED` | Text is [hidden behind another element](#text-in-front-and-behind) | `hiddenTextPx` 8, along the line |
| `BROKEN_WORD` *(warning)* | A word is [split over several lines](#broken-words) | |
| `SECTION_COLLAPSE` *(warning)* | A section [has no height](#collapsed-sections), because its content is missing | |
| `FORBIDDEN_TEXT` | Visible text matches a pattern you forbid | off until you set `forbiddenText` |

### What they ignore on purpose

These look like defects but are normal, so they are not reported:

- **Overflow:** content inside a scrolling or clipping ancestor, unless that ancestor [wraps the whole page](#page-wrappers); skip links and closed drawers that sit entirely off-screen.
- **Overlap:** absolutely positioned, fixed and sticky elements; floats; inline text that wraps over several lines; lines set so tightly that their boxes touch.
- **Clipping:** `text-overflow: ellipsis`, line clamping, `clip-path`, and visually hidden (`sr-only`) content.
- **Grid rows:** `auto`, `fr` and `minmax()` rows, which grow with their content. Items placed on named lines are not checked.
- **Peers:** items with different widths, such as a thumbnail beside its text.

### Text in front and behind

Text placed on top of a photo and text hidden behind it have the same boxes. The probe therefore asks the browser which one is in front, and reports only text that an opaque background, image or video covers. The finding names both elements, and replaces `UNINTENDED_OVERLAP` for the same pair.

Text on top is accepted when its box lies inside the other one and it does not run into other text there. Two cards that partly overlap are still `UNINTENDED_OVERLAP`, even if all their text can be read.

Not reported: text under see-through or faded boxes and small background icons, and under dialogs, menus, floats, sticky bars and anything positioned `absolute` or `fixed`. Text inside a shadow root or an iframe is not checked, nor text scrolled out of view in a scrolling box. Native drivers cannot tell which element is in front and report the rule as skipped.

### Broken words

With `overflow-wrap: anywhere` or `word-break: break-word`, a container that is too narrow splits words instead of overflowing. The finding quotes the first split word in the element.

Not reported: breaks after a hyphen, at `&shy;` or at `<wbr>`; text with `hyphens: auto`; Chinese, Japanese, Korean, Thai and other scripts that wrap between characters; and URLs, identifiers, code and anything over 30 letters.

### Collapsed sections

A section whose content is missing or did not load takes up no space, so nothing looks wrong. The rule covers `section`, `header`, `footer`, `nav`, `main`, `aside` and the matching roles. An empty section can be intended, so this is a warning; in `diff()` it means that the section had a height before.

Not reported: sections that hide what they contain, that show it out of flow, or that wait for it (`aria-live`, `aria-busy="true"`).

### Page wrappers

Many sites put `overflow-x: hidden` or `clip` on a box around the whole page. That hides the sideways scrolling, but whatever is too wide is still cut off at the edge of the screen. It is reported as `HORIZONTAL_OVERFLOW` and names the element, as it would be without the wrapper. A page wrapper spans the viewport and holds everything on the page; a clipping section among others is an ordinary container.

Decoration without text, controls or media may cross the edge, and so may floating boxes that are entirely off-screen and anything moved with `transform`, such as the slides of a carousel.

### Spilled content

Text and controls can be wider or taller than the box that holds them: a long name in a narrow table cell, or two lines in a one-line row. When they reach over other text, a control or an image, that is reported, whatever containers the two are in. The finding has `reason: "content-spill"`.

Nothing is reported when the excess is cut off (`CONTAINER_CLIP` covers that) or lands on empty space.

### Which elements are peers

In a flex row or a grid, children with the same tag, first class and width (within 2%) form a group. To group elements yourself, whatever their width, give them the same attribute value:

```html
<div data-spatial-peer-group="plans">…</div>
<div data-spatial-peer-group="plans">…</div>
```

### Which elements are popovers

Elements with the role `menu`, `listbox`, `dialog`, `alertdialog` or `tooltip`, an open `<dialog>`, an open element with the `popover` attribute, and anything marked `data-spatial-popover`.

## Diff rules

| Rule | Reports | Threshold |
|---|---|---|
| `GAP_COLLAPSE` | The space between two siblings halved, or nearly vanished | was at least `gapMinBeforePx` 8 and at most `proximityMaxPx` 96; now below `minGapPx` 2 or down by `gapCollapseRatio` 0.5 |
| `ALIGNMENT_DRIFT` | Siblings that shared an edge no longer do | shared within `alignBeforeTolPx` 2; now apart by more than `noiseFloorPx` 3 |
| `OVERLAP` | A new overlap, between siblings or from spilled content | as `UNINTENDED_OVERLAP` |
| `BREAKPOINT_OVERFLOW` | New or worse horizontal overflow | as `HORIZONTAL_OVERFLOW` |
| `CONTAINER_CLIP`, `GRID_ROW_CRUSH`, `PEER_ASYMMETRY` | New or worse than before | as the audit rule |
| `SECTION_COLLAPSE` *(warning)* | A section that had a height has none now | |

Alignment is compared only between siblings within `alignMaxDistPx` (64), or that share a grid row or column. Two unrelated elements that happen to line up do not count.

Elements are matched by `data-testid` or `id` ([or the attributes you choose](API.md#naming-elements)) first, then by kind and text. Adding or removing a list item does not shift the comparison.

## Severity

Errors make a report fail. Warnings are listed in the reports but do not (JUnit has no warnings, so they are left out there). Rules marked *(warning)* above are warnings unless you choose otherwise. Choose per rule in code:

```js
audit(snapshots, { rules: { PEER_ASYMMETRY: 'warning' } });
```

`true` turns a rule on with its default severity, and so does listing it in an array. The option works the same in `diff()`, `auditPage()`, `toPassSpatialAudit()` and recordings.

## Silencing a finding

From narrowest to broadest:

1. Mark an element and its contents in the HTML: `<div data-spatial-ignore>`.
2. Pass a selector: `--ignore ".ad-banner"`, or `ignoreSelectors` in code.
3. Turn a rule off:

   ```js
   audit(snapshots, { rules: { PEER_ASYMMETRY: false } });     // everything except this
   audit(snapshots, { rules: ['HORIZONTAL_OVERFLOW'] });       // only this
   ```

   In a `.ui` spec, list the rules you want: `layout: no-overflow, no-overlap`.
4. On the command line, `--fail-on HORIZONTAL_OVERFLOW,POPOVER_CLIP` still reports everything but fails only for those, warnings included.

If a common pattern is reported by mistake, please [open an issue](https://github.com/skad0/spatial-check/issues) with a small HTML example.
