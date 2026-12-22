import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { describe, it } from 'node:test';

import { audit } from '@spatial-check/core';
import { runStateflow } from '@spatial-check/stateflow';
import { androidXmlToSpatial, createAndroidDriver } from '../src/index.mjs';

const CLEAN_IDLE_XML = `<?xml version='1.0' encoding='UTF-8' standalone='yes' ?>
<hierarchy rotation="0">
  <node index="0" text="" resource-id="com.shop:id/root" class="android.widget.LinearLayout" clickable="false" scrollable="false" bounds="[0,0][1080,2400]">
    <node index="0" text="Order summary" resource-id="com.shop:id/title" class="android.widget.TextView" clickable="false" bounds="[48,120][900,216]" />
    <node index="1" text="Actions" resource-id="com.shop:id/actions_btn" class="android.widget.Button" content-desc="Actions" clickable="true" bounds="[48,264][360,396]" />
    <node index="2" text="Pay now" resource-id="com.shop:id/pay_btn" class="android.widget.Button" content-desc="Pay now" clickable="true" bounds="[48,444][1032,588]" />
  </node>
</hierarchy>`;

const MENU_OPEN_XML = `<?xml version='1.0' encoding='UTF-8' standalone='yes' ?>
<hierarchy rotation="0">
  <node index="0" text="" resource-id="com.shop:id/root" class="android.widget.LinearLayout" clickable="false" bounds="[0,0][1080,2400]">
    <node index="0" text="Order summary" resource-id="com.shop:id/title" class="android.widget.TextView" bounds="[48,120][900,216]" />
    <node index="1" text="" resource-id="com.shop:id/menu" class="android.widget.PopupWindow" bounds="[300,360][960,720]">
      <node index="0" text="Edit invoice" resource-id="com.shop:id/item_edit" class="android.widget.TextView" clickable="true" bounds="[324,384][936,516]" />
      <node index="1" text="Delete" resource-id="com.shop:id/item_del" class="android.widget.TextView" clickable="true" bounds="[324,540][936,672]" />
    </node>
  </node>
</hierarchy>`;

const BUGGY_ANDROID_XML = `<?xml version='1.0' encoding='UTF-8' standalone='yes' ?>
<hierarchy rotation="0">
  <node index="0" text="" resource-id="com.shop:id/root" class="android.widget.LinearLayout" bounds="[0,0][1080,2400]">
    <!-- Overflows 360dp (1080px @ 3x) screen width: 1260px = 420dp -->
    <node index="0" text="Wide CTA comp-leak-9" resource-id="com.shop:id/wide_cta" class="android.widget.Button" clickable="true" bounds="[60,120][1260,264]" />
    <!-- Overlapping sibling TextViews -->
    <node index="1" text="Title" resource-id="com.shop:id/t1" class="android.widget.TextView" bounds="[48,300][600,420]" />
    <node index="2" text="Subtitle" resource-id="com.shop:id/t2" class="android.widget.TextView" bounds="[48,360][600,480]" />
    <!-- Undersized 16dp x 16dp (48px @ 3x) tap target -->
    <node index="3" text="x" resource-id="com.shop:id/tiny_close" class="android.widget.ImageButton" clickable="true" bounds="[48,540][96,588]" />
    <!-- Asymmetric cards in RecyclerView row -->
    <node index="4" text="" resource-id="com.shop:id/cards" class="androidx.recyclerview.widget.RecyclerView" bounds="[0,660][1080,1400]">
      <node index="0" text="" resource-id="com.shop:id/card_a" class="android.widget.FrameLayout" bounds="[30,660][510,960]">
        <node index="0" text="Plan A" class="android.widget.TextView" bounds="[60,690][480,750]" />
      </node>
      <node index="1" text="" resource-id="com.shop:id/card_b" class="android.widget.FrameLayout" bounds="[540,660][1020,1200]">
        <node index="0" text="Plan B" class="android.widget.TextView" bounds="[570,690][990,750]" />
      </node>
    </node>
  </node>
</hierarchy>`;

describe('@spatial-check/driver-android — UIAutomator2 XML Mapper & ADB AppDriver', () => {
  it('maps Android UIAutomator XML into dp SpatialSnapshot and detects overflow, overlap, tap-size, peer-asymmetry & forbidden-text', () => {
    const { snapshot } = androidXmlToSpatial(BUGGY_ANDROID_XML, {
      density: 3,
      screenWidthPx: 1080,
      screenHeightPx: 2400,
      packageName: 'com.shop',
    });

    assert.equal(snapshot.viewportWidthPx, 360);
    assert.equal(snapshot.viewportHeightPx, 800);

    const report = audit([snapshot], { minTargetPx: 24, forbiddenText: [/\bcomp-[a-z0-9-]+\b/] });
    assert.equal(report.ok, false);
    const kinds = new Set(report.findings.map((f) => f.kind));
    assert.ok(kinds.has('HORIZONTAL_OVERFLOW'), 'should detect dp horizontal overflow');
    assert.ok(kinds.has('UNINTENDED_OVERLAP'), 'should detect overlapping siblings');
    assert.ok(kinds.has('TARGET_TOO_SMALL'), 'should detect 16dp tiny button');
    assert.ok(kinds.has('PEER_ASYMMETRY'), 'should detect asymmetric RecyclerView cards');
    assert.ok(kinds.has('FORBIDDEN_TEXT'), 'should detect leaked internal string');
  });

  it('runs a multi-state .ui spec through createAndroidDriver (Tier-1), resolving click|tap to tap & skipping Tier-2 rules', async () => {
    let screenState = 'Idle';
    const adbCalls = [];

    const driver = createAndroidDriver({
      packageName: 'com.shop',
      execAdb: async (args) => {
        adbCalls.push(args);
        if (args[0] === 'shell' && args[1] === 'wm' && args[2] === 'size') return 'Physical size: 1080x2400\n';
        if (args[0] === 'shell' && args[1] === 'wm' && args[2] === 'density') return 'Physical density: 480\n';
        if (args[0] === 'shell' && args[1] === 'am') {
          screenState = 'Idle';
          return '';
        }
        if (args[0] === 'exec-out' && args[1] === 'uiautomator') {
          return screenState === 'MenuOpen' ? MENU_OPEN_XML : CLEAN_IDLE_XML;
        }
        if (args[0] === 'shell' && args[1] === 'input' && args[2] === 'tap') {
          const x = Number(args[3]);
          const y = Number(args[4]);
          if (x > 100 && y > 250 && y < 410) screenState = 'MenuOpen';
          else if (x < 300 || x > 960 || y < 360 || y > 720) screenState = 'Idle'; // outside the menu
          return '';
        }
        if (args[0] === 'shell' && args[1] === 'input' && args[2] === 'keyevent') {
          screenState = 'Idle';
          return '';
        }
        return '';
      },
    });

    const spec = `
app AndroidShop @ 360
always:
  layout: strict
  tap >= 24px

state Idle (open "shop://checkout"):
  see "Order summary", button "Pay now"
  -> click|tap "Actions" => MenuOpen

state MenuOpen:
  see menu ["Edit invoice", "Delete"]
  keep: alignment
  -> press Escape | click outside => Idle
`;

    const result = await runStateflow(spec, driver, { strategy: 'smart' });
    assert.equal(result.ok, true, `Expected Android smart run to pass: ${JSON.stringify(result.runs, null, 2)}`);
    assert.equal(result.platform, 'android');
    assert.equal(result.geometryTier, 'tier1-bounds');
    assert.equal(result.stats.coveredStates, 2);
    assert.equal(result.stats.coveredTransitions, 3);
    // Tier-2 rules explicitly marked skipped
    const skipped = result.runs[0].skippedRules.map((s) => s.rule).sort();
    assert.deepEqual(skipped, ['BROKEN_WORD', 'CONTAINER_CLIP', 'GRID_ROW_CRUSH', 'SECTION_COLLAPSE', 'TEXT_OCCLUDED']);
    // Verified real ADB tap coordinates on Actions button center (204, 330)
    assert.ok(adbCalls.some((c) => c[2] === 'tap' && c[3] === '204' && c[4] === '330'));
    assert.ok(adbCalls.some((c) => c[2] === 'keyevent' && c[3] === 'KEYCODE_ESCAPE'));
  });

  it('fetches tier2HookUrl by itself and never claims rules it cannot evaluate', async (t) => {
    const xml = '<hierarchy><node class="android.widget.FrameLayout" resource-id="card" bounds="[0,0][300,100]" clips-children="true"><node class="android.widget.TextView" text="Tall" bounds="[0,0][300,400]"/></node></hierarchy>';
    t.mock.method(globalThis, 'fetch', async (url) => ({ ok: true, text: async () => (url === 'http://127.0.0.1:9000/tree' ? xml : '') }));
    const driver = createAndroidDriver({
      tier2HookUrl: 'http://127.0.0.1:9000/tree',
      density: 1,
      screenWidthPx: 300,
      execAdb: async (args) => (args.includes('uiautomator') ? assert.fail('must use the hook, not the Tier 1 dump') : ''),
    });
    driver.screenshot = async (outPath) => outPath; // keep failure PNGs out of the working tree
    const result = await runStateflow('app T\nstate S:\n  see "Tall"\n  -> wait 1ms => K\nstate K:\n  see "Tall"\n  keep: clip, grid\n', driver);
    assert.deepEqual(result.runs[0].steps[0].audit.findings.map((f) => f.kind), ['CONTAINER_CLIP']);
    assert.deepEqual(result.runs[0].skippedRules.map((s) => s.rule).sort(), ['BROKEN_WORD', 'DIFF:GRID_ROW_CRUSH', 'GRID_ROW_CRUSH', 'SECTION_COLLAPSE', 'TEXT_OCCLUDED']);
  });

  it('uses override size and density, and quotes text for the device shell', async () => {
    const calls = [];
    const driver = createAndroidDriver({
      execAdb: async (args) => {
        calls.push(args);
        if (args.includes('size')) return 'Physical size: 1440x3200\nOverride size: 1080x2400\n';
        if (args.includes('density')) return 'Physical density: 480\nOverride density: 420\n';
        return '<hierarchy><node class="android.widget.EditText" text="Note" clickable="true" bounds="[0,0][300,100]"/></hierarchy>';
      },
    });
    await driver.start();
    const [snapshot] = await driver.observeGeometry();
    assert.equal(snapshot.viewportWidthPx, 411); // 1080 / (420 / 160)

    const typed = `a&b; $5 'q' "z"`;
    await driver.perform({ verb: 'fill', target: { text: 'Note' }, value: typed });
    const sent = calls.at(-1);
    assert.equal(sent[0], 'shell');
    // What the device shell makes of the joined command line:
    const seen = execFileSync('sh', ['-c', `printf '%s\\n' ${sent.slice(1).join(' ')}`], { encoding: 'utf8' }).trim().split('\n');
    assert.deepEqual(seen, ['input', 'text', typed.replace(/ /g, '%s')]);

    await driver.reset('shop://item?id=1&ref=a');
    assert.equal(calls.at(-1).at(-1), `'shop://item?id=1&ref=a'`);
  });

  it('skips hover, which touch platforms do not have', async () => {
    const driver = createAndroidDriver({
      density: 1,
      screenWidthPx: 300,
      execAdb: async () => '<hierarchy><node class="android.widget.Button" text="Info" clickable="true" bounds="[0,0][300,100]"/></hierarchy>',
    });
    const result = await runStateflow('app T\nstate S:\n  see "Info"\n  -> hover "Info" => H\nstate H:\n  see "Info"\n', driver);
    assert.equal(result.ok, true);
  });

  const android = (dump, options = {}) => {
    const calls = [];
    const driver = createAndroidDriver({
      density: 1, screenWidthPx: 400, screenHeightPx: 800, actionTimeoutMs: 50,
      execAdb: async (args) => {
        calls.push(args.slice(1).join(' '));
        return args.includes('uiautomator') ? (typeof dump === 'function' ? dump(calls) : dump) : '';
      },
      ...options,
    });
    return { driver, calls, inputs: () => calls.filter((c) => c.startsWith('input')) };
  };
  const view = (cls, text, bounds, attrs = '', children = '') => `<node class="android.widget.${cls}" text="${text}" bounds="${bounds}" ${attrs}>${children}</node>`;
  const dumpOf = (nodes, rotation = 0) => `<hierarchy rotation="${rotation}">${nodes}</hierarchy>`;
  const map = (nodes, rotation) => androidXmlToSpatial(dumpOf(nodes, rotation), { density: 1, screenWidthPx: 400, screenHeightPx: 800 });

  it('fails when there is no dump instead of checking an empty screen', async () => {
    for (const output of ['ERROR: could not get idle state.\n', '<hierarchy rotation="0"></hierarchy>']) {
      const { driver } = android(output);
      driver.screenshot = async (file) => file;
      const result = await runStateflow('app T\nstate A:\n  not see "Error"\n', driver, { assertTimeoutMs: 20 });
      assert.equal(result.ok, false);
      assert.match(result.runs[0].steps[0].actionError.message, /no UI dump/);
    }
  });

  it('maps roles, character references, rotation and views in empty containers', () => {
    const roles = ['RadioButton', 'ToggleButton', 'Switch', 'ImageButton', 'DropDownListView'].map((c) => map(view(c, 'x', '[0,0][50,50]')).semanticNodes[0].role);
    assert.deepEqual(roles, ['radio', 'checkbox', 'switch', 'button', 'menu']);
    assert.equal(map(view('TextView', 'Hi&#10;you &#x1F600; &amp;#10;', '[0,0][50,50]')).semanticNodes[0].text, 'Hi\nyou 😀 &#10;');
    assert.equal(map(view('Button', 'Pay', '[700,0][800,50]'), 1).snapshot.viewportWidthPx, 800);
    assert.equal(map(view('FrameLayout', '', '[0,0][0,0]', '', view('Button', 'Pay', '[0,0][50,50]'))).semanticNodes[0].name, 'Pay');
    const scroller = map(view('ScrollView', '', '[0,0][400,800]', 'scrollable="true" clips-children="true" scroll-height-dp="3000"')).snapshot;
    assert.deepEqual(audit([scroller]).findings, []);
  });

  it('shows ids to actions but not to see', async () => {
    const icon = dumpOf(view('ImageView', '', '[0,0][50,50]', 'resource-id="com.shop:id/error_icon"'));
    const { driver, inputs } = android(icon);
    assert.equal((await runStateflow('app T\nstate A:\n  not see "error"\n', driver)).ok, true);
    await driver.perform({ verb: 'tap', target: { text: 'com.shop:id/error_icon' } });
    assert.deepEqual(inputs(), ['input tap 25 25']);
  });

  it('compares heights only between items of the same width', () => {
    const row = (...items) => map(view('LinearLayout', '', '[0,0][400,300]', '', items.map(([x1, x2, y2]) => view('FrameLayout', '', `[${x1},0][${x2},${y2}]`, '', view('TextView', 'x', `[${x1},0][${x2},10]`))).join(''))).snapshot;
    assert.deepEqual(audit([row([0, 80, 80], [100, 380, 40])]).findings, [], 'thumbnail and text');
    assert.deepEqual(audit([row([0, 180, 80], [200, 380, 40])]).findings.map((f) => f.kind), ['PEER_ASYMMETRY']);
  });

  it('scrolls in every direction, and to a target until it appears', async () => {
    const plain = android(dumpOf(view('TextView', 'Top', '[0,0][50,50]')));
    for (const direction of ['down', 'up', 'left', 'right']) await plain.driver.perform({ verb: 'scroll', direction });
    await plain.driver.perform({ verb: 'swipe', direction: 'left' });
    assert.deepEqual(plain.inputs(), ['input swipe 200 600 200 240 250', 'input swipe 200 240 200 600 250', 'input swipe 80 400 320 400 250', 'input swipe 320 400 80 400 250', 'input swipe 200 400 40 400 220']);
    await assert.rejects(plain.driver.perform({ verb: 'scroll', target: { text: 'Footer' } }), /could not scroll to/);

    const long = android((calls) => dumpOf(view('TextView', ['Top', 'Middle', 'Footer'][calls.filter((c) => c.includes('swipe')).length] ?? 'End', '[0,0][50,50]')));
    await long.driver.perform({ verb: 'scroll', target: { text: 'Footer' } });
    assert.equal(long.inputs().length, 2);
  });

  it('waits for a target, replaces text on fill, clears long text and refuses key combinations', async () => {
    let dumps = 0;
    const late = android(() => (++dumps < 3 ? 'ERROR' : dumpOf(view('Button', 'Save as draft', '[0,0][10,10]') + view('Button', 'Save', '[20,0][40,20]'))), { actionTimeoutMs: 2000 });
    await late.driver.perform({ verb: 'click', target: { role: 'button', name: 'Save' } });
    assert.deepEqual(late.inputs(), ['input tap 30 10']);

    const long = 'someone.with.long.name@example.com';
    const field = android(dumpOf(view('EditText', long, '[0,0][50,50]')));
    await field.driver.perform({ verb: 'fill', target: { role: 'input', name: long }, value: 'new' });
    const [, clear, type] = field.inputs();
    assert.equal(clear.match(/KEYCODE_DEL/g).length, long.length);
    assert.equal(type, 'input text new');
    await field.driver.perform({ verb: 'press', key: 'ArrowDown' });
    assert.equal(field.inputs().at(-1), 'input keyevent KEYCODE_DPAD_DOWN');
    await assert.rejects(field.driver.perform({ verb: 'press', key: 'Meta+K' }), /combination/);
  });

  it('stops the app before a deep link, and keeps the size and density it was given', async () => {
    const { driver, calls } = android('', { packageName: 'com.shop' });
    await driver.reset('shop://cart');
    assert.deepEqual(calls, ['am force-stop com.shop', 'am start -W -a android.intent.action.VIEW -d shop://cart']);
    const own = createAndroidDriver({
      density: 2,
      execAdb: async (args) => (args.includes('size') ? 'Physical size: 400x800' : args.includes('density') ? 'Physical density: 480' : dumpOf(view('TextView', 'x', '[0,0][9,9]'))),
    });
    await own.start();
    assert.equal((await own.observeGeometry())[0].viewportWidthPx, 200);
  });
});
