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
          else if (x <= 10 && y <= 10) screenState = 'Idle';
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
});
