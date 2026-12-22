// `see` / `not see` against real Chromium markup.

import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { launchChromium } from '@spatial-check/core/playwright';
import { captureSemanticTree } from '@spatial-check/driver-web';
import { parseStateflow } from '../src/index.mjs';
import { evaluateSemanticAssertions } from '../src/semantics.mjs';

describe('Semantic assertions in real Chromium', () => {
  let browser;
  let page;
  before(async () => {
    browser = await launchChromium();
    page = await browser.newPage();
  });
  after(() => browser?.close());

  async function check(html, assertions) {
    await page.setContent(html);
    await page.waitForFunction(() => [...document.querySelectorAll('iframe')].every((f) => f.contentDocument?.body?.childElementCount > 0));
    const nodes = await page.evaluate(captureSemanticTree);
    for (const [line, expected] of assertions) {
      const ir = parseStateflow(`app T\nstate S (open "/"):\n  ${line}\n`);
      const result = evaluateSemanticAssertions(ir.states.S.assertions, nodes);
      assert.equal(result.ok, expected, `${line}: ${result.failures.map((f) => f.message).join('; ')}`);
    }
  }

  it('matches text of any length', () =>
    check(`<p>${'lorem '.repeat(400)}TAIL-MARKER</p>`, [
      ['see "TAIL-MARKER"', true],
      ['not see "TAIL-MARKER"', false],
      ['not see "ABSENT"', true],
    ]));

  it('names native form controls from their labels and gives them their ARIA role', () =>
    check(
      `<label for=e>Email</label><input id=e>
       <label>Country <select><option>Canada<option>Chile</select></label>
       <span id=q>Quantity</span><input type=number aria-labelledby=q>
       <label><input type=checkbox> Accept terms</label><label><input type=radio name=r> Monthly</label>
       <input type=submit value="Pay now"><input type=search placeholder="Find invoice">`,
      [
        ['see textbox "Email", combobox "Country", textbox "Quantity", spinbutton "Quantity"', true],
        ['see checkbox "Accept terms", radio "Monthly", button "Pay now", searchbox "Find invoice"', true],
        ['see "Canada"', true],
        ['not see "Chile"', true],
        ['not see textbox "Accept terms"', true],
      ],
    ));

  it('requires listed items to be inside the container', () =>
    check(
      `<ul role=menu><li role=menuitem>Copy</li><li role=menuitem>Paste</li></ul><button>Edit profile</button>
       <ul role=menu><li role=menuitem>Rename</li></ul>`,
      [
        ['see menu ["Copy", "Paste"]', true],
        ['see menu ["Edit"]', false],
        ['see menu ["Copy", "Rename"]', false],
        ['not see menu ["Edit"]', true],
      ],
    ));

  it('sees same-origin iframes and shadow roots but not hidden content', () =>
    check(
      `<iframe srcdoc="<h1>Framed title</h1>"></iframe>
       <div><template shadowrootmode=open><button>Shadow pay</button></template></div>
       <div style="opacity:0">Faded</div><div style="display:none">Gone</div>
       <div style="visibility:hidden">Veiled <b style="visibility:visible">Unmasked</b></div>
       <details><summary>More</summary>Folded</details>
       <div style="display:contents"><h2>Boxless</h2></div>
       <button><span aria-hidden=true>&#9733;</span> Save<svg width=8 height=8><title>icon name</title></svg></button>`,
      [
        ['see heading "Framed title"', true],
        ['see "Unmasked", "More", heading "Boxless", button "Save", "\u2605"', true],
        ['not see "Faded", "Gone", "Veiled", "Folded", "icon name"', true],
      ],
    ));

  it('does not see a closed off-canvas drawer, and sees it once open', async () => {
    const drawer = (style) => `<nav style="position: fixed; left: 0; top: 0; width: 200px; ${style}"><a href="#">Reports</a></nav><p>Page</p>`;
    await check(drawer('transform: translateX(-100%)'), [['not see "Reports", link "Reports"', true], ['see "Page"', true]]);
    await check(drawer(''), [['see link "Reports"', true]]);
  });
});
