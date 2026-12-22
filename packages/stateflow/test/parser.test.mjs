import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';

import { StateflowSyntaxError, exportMermaid, parseStateflow, parseStateflowFile } from '../src/index.mjs';

const CHECKOUT_SPEC = `
app Checkout @ 1280, 768, 390
base "http://localhost:3000"

# Global invariants
always:
  layout: no-overflow, no-overlap, no-clip, no-popover-clip, symmetric-peers, no-grid-crush
  tap >= 24px
  forbid /comp-[a-z0-9-]+|\\{\\{[^}]+\\}\\}/i

alias activate = click | tap
alias confirm  = click | tap | press Enter

setup LoggedIn:
  do seedCart(items: 2)
  open "/checkout"
  wait "Order summary"

state Idle:
  entry: use LoggedIn
  see "Order summary", button "Pay now"
  not see "Something went wrong"
  -> click|tap "Actions"               => MenuOpen
  -> activate "Expand details"         => DetailsOpen
  -> fill "Promo code" = "SAVE20" then confirm "Apply" => PromoApplied

state MenuOpen:
  see menu ["Edit invoice", "Duplicate", "Delete"]
  keep: alignment, gaps
  -> press Escape | click outside      => Idle
  -> click|tap "Delete"                => ConfirmDelete

state ConfirmDelete:
  see dialog "Delete invoice?", button "Confirm"
  capture screenshot
  -> click|tap "Cancel"                => Idle

state DetailsOpen:
  see "Shipping breakdown"
  keep: alignment
  -> click|tap "Actions"               => DetailsAndMenu
  -> click|tap "Collapse details"      => Idle

state DetailsAndMenu:
  see "Shipping breakdown", menu ["Edit invoice", "Delete"]
  -> press Escape                      => DetailsOpen

state PromoApplied:
  see "20% discount applied"
  keep: alignment, gaps
  -> activate "Expand details"         => DetailsOpen

flow happy_promo:
  Idle -> PromoApplied -> DetailsOpen
`;

describe('Stateflow .ui DSL Parser -> StateGraph IR & Mermaid', () => {
  it('compiles the full DESIGN_SPEC.md Checkout spec cleanly with multi-trigger & alias expansion', () => {
    const ir = parseStateflow(CHECKOUT_SPEC);

    assert.equal(ir.irVersion, 1);
    assert.equal(ir.app, 'Checkout');
    assert.equal(ir.baseUrl, 'http://localhost:3000');
    assert.deepEqual(ir.viewports, [1280, 768, 390]);
    assert.equal(ir.always.minTargetPx, 24);
    assert.equal(ir.always.layoutRules.length, 6);
    assert.equal(ir.always.forbiddenText.length, 1);
    assert.equal(ir.always.forbiddenText[0].flags, 'i');

    assert.deepEqual(ir.entryStates, ['Idle']);
    assert.equal(ir.setups.LoggedIn.length, 3);
    assert.deepEqual(ir.setups.LoggedIn[0], { kind: 'hook', hook: 'seedCart', args: { items: 2 } });

    // Assertions on Idle & MenuOpen & ConfirmDelete
    assert.equal(ir.states.Idle.assertions.length, 3);
    assert.deepEqual(ir.states.Idle.assertions[1], { kind: 'see', negated: false, target: { role: 'button', name: 'Pay now' } });
    assert.equal(ir.states.Idle.assertions[2].negated, true);
    assert.deepEqual(ir.states.MenuOpen.assertions[0].target, { role: 'menu', items: ['Edit invoice', 'Duplicate', 'Delete'] });
    assert.deepEqual(ir.states.MenuOpen.diffRules, ['ALIGNMENT_DRIFT', 'GAP_COLLAPSE']);
    assert.equal(ir.states.ConfirmDelete.captureScreenshot, true);

    // Inline `click|tap "Actions"` preserves multiInput: true
    const idleToMenu = ir.transitions.find((t) => t.from === 'Idle' && t.to === 'MenuOpen');
    assert.ok(idleToMenu);
    assert.deepEqual(idleToMenu.steps[0].verbs, ['click', 'tap']);
    assert.equal(idleToMenu.multiInput, true);

    // Pure verb alias `activate` expands to `['click', 'tap']`
    const idleToDetails = ir.transitions.find((t) => t.from === 'Idle' && t.to === 'DetailsOpen');
    assert.ok(idleToDetails);
    assert.deepEqual(idleToDetails.steps[0].verbs, ['click', 'tap']);
    assert.equal(idleToDetails.steps[0].alias, 'activate');

    // Mixed alias `confirm = click | tap | press Enter` after `fill ... then confirm "Apply"` produces 3 edges!
    const promoEdges = ir.transitions.filter((t) => t.from === 'Idle' && t.to === 'PromoApplied');
    assert.equal(promoEdges.length, 3);
    assert.equal(promoEdges[0].steps.length, 2);
    assert.deepEqual(promoEdges[0].steps[0], { kind: 'action', verbs: ['fill'], target: { text: 'Promo code' }, value: 'SAVE20' });
    assert.deepEqual(promoEdges[0].steps[1].verbs, ['click']);
    assert.deepEqual(promoEdges[1].steps[1].verbs, ['tap']);
    assert.deepEqual(promoEdges[2].steps[1], { kind: 'action', verbs: ['press'], key: 'Enter' });

    // Compound disjunction `press Escape | click outside => Idle` produces 2 edges
    const menuToIdle = ir.transitions.filter((t) => t.from === 'MenuOpen' && t.to === 'Idle');
    assert.equal(menuToIdle.length, 2);
    assert.deepEqual(menuToIdle[0].steps[0], { kind: 'action', verbs: ['press'], key: 'Escape' });
    assert.deepEqual(menuToIdle[1].steps[0], { kind: 'action', verbs: ['click'], target: { kind: 'outside' } });

    // Validation clean
    assert.equal(ir.validation.valid, true, `Expected valid IR, errors: ${JSON.stringify(ir.validation.errors)}`);
    assert.deepEqual(ir.validation.warnings, []);
    assert.deepEqual(ir.flows, [{ name: 'happy_promo', states: ['Idle', 'PromoApplied', 'DetailsOpen'] }]);
  });

  it('expands inline click|tap combos into separate edges when expandVerbCombos: true', () => {
    const src = `
app Mini @ 390
state A (open "/"):
  -> click|tap "Go" => B
state B:
  see "Done"
`;
    const compact = parseStateflow(src);
    assert.equal(compact.transitions.length, 1);
    assert.deepEqual(compact.transitions[0].steps[0].verbs, ['click', 'tap']);

    const expanded = parseStateflow(src, { expandVerbCombos: true });
    assert.equal(expanded.transitions.length, 2);
    assert.deepEqual(expanded.transitions[0].steps[0].verbs, ['click']);
    assert.deepEqual(expanded.transitions[1].steps[0].verbs, ['tap']);
  });

  it('supports single-line always, shorthand entry, and file imports', () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'stateflow-import-'));
    try {
      fs.writeFileSync(
        path.join(tmpDir, 'common.ui'),
        `alias act = click | tap\nsetup Boot:\n  open "/"\n`,
        'utf8',
      );
      const mainPath = path.join(tmpDir, 'main.ui');
      fs.writeFileSync(
        mainPath,
        `app Imported @ 1280\nimport "./common.ui"\nalways: no overflow, tap >= 24px\nstate Home:\n  entry: use Boot\n  -> act "Next" => Next\nstate Next:\n  see "Hi"\n`,
        'utf8',
      );
      const ir = parseStateflowFile(mainPath);
      assert.equal(ir.validation.valid, true);
      assert.equal(ir.always.minTargetPx, 24);
      assert.deepEqual(ir.always.layoutRules, ['HORIZONTAL_OVERFLOW']);
      assert.deepEqual(ir.transitions[0].steps[0].verbs, ['click', 'tap']);
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('exports valid Mermaid stateDiagram-v2', () => {
    const ir = parseStateflow(CHECKOUT_SPEC);
    const mmd = exportMermaid(ir);
    assert.match(mmd, /^stateDiagram-v2/m);
    assert.match(mmd, /\[\*\] --> Idle/);
    assert.match(mmd, /Idle --> MenuOpen : click\|tap 'Actions'/);
    assert.match(mmd, /MenuOpen --> Idle : press Escape/);
    assert.match(mmd, /MenuOpen --> Idle : click outside/);
  });

  it('reports line-numbered syntax errors and static validation errors/warnings', () => {
    assert.throws(
      () => parseStateflow('app Broken\nstate A:\n  -> bad transition without arrow\n'),
      (err) => err instanceof StateflowSyntaxError && err.line === 3,
    );

    const badIr = parseStateflow(`
app Invalid @ 390
state Start:
  entry: use MissingSetup
  -> click "Go" => GhostState
state Orphan:
  see "Never reached"
flow bad_flow:
  Start -> Orphan
`);
    assert.equal(badIr.validation.valid, false);
    assert.ok(badIr.validation.errors.some((e) => e.includes('MissingSetup')));
    assert.ok(badIr.validation.errors.some((e) => e.includes('GhostState')));
    assert.ok(badIr.validation.errors.some((e) => e.includes('no direct transition')));
    assert.ok(badIr.validation.warnings.some((w) => w.includes('Orphan') && w.includes('unreachable')));
  });

  const wrap = (body, head = '') => `app T @ 1280\n${head}state S (open "/"):\n${body}`;

  it('parses every ARIA role it documents and rejects targets that could never match', () => {
    const ir = parseStateflow(wrap('  not see alert "Failed", combobox "Country", switch "Dark mode"\n'));
    assert.deepEqual(ir.states.S.assertions.map((a) => a.target.role), ['alert', 'combobox', 'switch']);
    for (const bad of ['not see alrt "Failed"', 'not see Oops', 'see button', 'see menuu ["Edit"]', 'see "a" "b"']) {
      assert.throws(() => parseStateflow(wrap(`  ${bad}\n`)), (e) => e instanceof StateflowSyntaxError && e.line === 3, bad);
    }
  });

  it('keeps layout rules when an inline always only adds other invariants', () => {
    const tap = parseStateflow(wrap('  see "x"\n', 'always: tap >= 24px\n'));
    assert.equal(tap.always.layoutRules.length, 9);
    assert.equal(tap.always.minTargetPx, 24);

    const mixed = parseStateflow(wrap('  see "x"\n', 'always: layout: strict, tap >= 24px, forbid /a/, "b"\n'));
    assert.equal(mixed.always.layoutRules.length, 9);
    assert.equal(mixed.always.minTargetPx, 24);
    assert.equal(mixed.always.forbiddenText.length, 2);

    const narrowed = parseStateflow(wrap('  see "x"\n', 'always: tap >= 24px, no overflow\n'));
    assert.deepEqual(narrowed.always.layoutRules, ['HORIZONTAL_OVERFLOW']);
  });

  it('validates and alias-expands entry and setup steps', () => {
    const ok = parseStateflow('app T\nalias go = click | tap\nsetup L:\n  go "Login"\nstate S:\n  entry: use L then go "Start"\n  see "x"\n');
    assert.equal(ok.validation.valid, true, ok.validation.errors.join());
    assert.deepEqual(ok.setups.L[0].verbs, ['click', 'tap']);
    assert.deepEqual(ok.states.S.entry[1].verbs, ['click', 'tap']);

    const bad = parseStateflow('app T\nsetup L:\n  clik "Login"\nsetup Loop:\n  use Loop\nstate S:\n  entry: use L then taap "Start"\n  see "x"\n');
    const errors = bad.validation.errors.join('\n');
    assert.match(errors, /Setup "L" uses unknown verb or undefined alias "clik"/);
    assert.match(errors, /State "S" uses unknown verb or undefined alias "taap"/);
    assert.match(errors, /Setup "Loop" uses itself recursively/);
  });

  it('accepts second-based waits and rejects incomplete actions', () => {
    assert.equal(parseStateflow(wrap('  -> wait 1.5s => S\n')).transitions[0].steps[0].durationMs, 1500);
    assert.throws(() => parseStateflow(wrap('  -> wait 2sec => S\n')), StateflowSyntaxError);
    assert.throws(() => parseStateflow(wrap('  -> scroll sideways => S\n')), StateflowSyntaxError);
    for (const [step, re] of [['fill "Email"', /without a value/], ['click', /without a target/], ['click "A" = "B"', /does not accept one/]]) {
      assert.match(parseStateflow(wrap(`  -> ${step} => S\n`)).validation.errors.join(), re);
    }
  });

  it('merges imported always layout rules, lets the importer override them, and warns about dropped states', () => {
    const files = { 'c.ui': 'always:\n  layout: no-overflow\nstate Lost:\n  see "x"\n' };
    const resolveImport = (p) => ({ source: files[p], baseDir: '.' });
    const inherited = parseStateflow(wrap('  see "x"\n', 'import "c.ui"\n'), { resolveImport });
    assert.deepEqual(inherited.always.layoutRules, ['HORIZONTAL_OVERFLOW']);
    assert.match(inherited.validation.warnings.join(), /Lost/);
    const overridden = parseStateflow(wrap('  see "x"\n', 'import "c.ui"\nalways: layout: no-clip\n'), { resolveImport });
    assert.deepEqual(overridden.always.layoutRules, ['CONTAINER_CLIP']);
  });
});

describe('Specs that look right but would check nothing are rejected', () => {
  const spec = (line, head = '') => `app T\n${head}state A (open "/"):\n  ${line}\nstate B:\n  see "x"\n`;
  const REJECTED = [
    ['a missing comma between items', 'not see menu ["Edit" "Delete"]', /Expected one quoted string/],
    ['a missing comma after forbid', 'forbid "TODO" "FIXME"', /Expected one quoted string/],
    ['empty text', 'not see ""', /must not be empty/],
    ['an empty name', 'not see button " "', /must not be empty/],
    ['outside as something to see', 'not see outside', /a place to click/],
    ['an invalid pattern', 'forbid /(/', /Invalid pattern/],
    ['an unknown flag', 'forbid /undefined/v', /Invalid forbidden text/],
    ['unquoted forbidden text', 'forbid undefined|NaN', /Invalid forbidden text/],
    ['two strings after click', '-> click "Save" "Now" => B', /Invalid target/],
    ['a size in the wrong unit', 'tap >= 24pt', /Unrecognized invariant clause "tap >= 24pt"/],
    ['forbid with nothing to forbid', 'forbid', /Unrecognized invariant clause/],
    ['a malformed forbid before other clauses', 'forbid/a/, no-clip', /Unrecognized invariant clause/],
    ['a rule named like an object member', 'layout: constructor', /Unknown layout rule/],
  ];
  for (const [name, line, message] of REJECTED) {
    it(name, () => assert.throws(() => parseStateflow(spec(line)), message));
  }

  it('names declared twice, unless the first one is imported', () => {
    for (const twice of ['setup S:\n  open "/a"\nsetup S:\n  open "/b"\n', 'alias a = click\nalias a = tap\n', 'flow f:\n  A\nflow f:\n  A\n']) {
      assert.throws(() => parseStateflow(spec('see "x"', twice)), /Duplicate (?:setup|alias|flow) declaration/);
    }
    const ir = parseStateflow(spec('see "x"', 'import "c.ui"\nalias a = tap\n'), { resolveImport: () => ({ source: 'alias a = click\n' }) });
    assert.deepEqual(ir.aliases.a.raw, 'tap');
  });

  it('graph mistakes: empty or unreachable flows, verbs that cannot be combined', () => {
    const errors = (source) => parseStateflow(source).validation.errors.join('\n');
    assert.match(errors(spec('see "x"', 'flow f:\n')), /Flow "f" lists no states/);
    assert.match(errors(`${spec('-> click "x" => B')}flow f:\n  B\n`), /starts at "B", which is not an entry state/);
    assert.match(errors(spec('-> click|press Enter => B')), /"press" must be separate/);
    assert.match(errors(spec('-> use toString => B')), /undefined setup "toString"/);
  });

  it('accepts escaped backslashes, `#` in patterns and states named like object members', () => {
    const { states, validation } = parseStateflow('app T\nstate constructor:\n  see "C:\\\\" # note\n  forbid /a/,/#[/]b/ # note\n');
    assert.equal(validation.valid, true);
    assert.deepEqual(states.constructor.assertions[0].target, { text: 'C:\\' });
    assert.deepEqual(states.constructor.invariants.forbiddenText.map((f) => f.pattern), ['a', '#[/]b']);
  });
});

describe('Aliases', () => {
  const steps = (aliases, action) => {
    const { transitions, validation } = parseStateflow(`app T\n${aliases}\nstate A:\n  -> ${action} => A\n`);
    assert.deepEqual(validation.errors, []);
    return transitions.map((t) => t.steps.map(({ kind: _kind, alias: _alias, ...step }) => step));
  };
  it('keep a duration or direction, and pass a target only to steps that take one', () => {
    assert.deepEqual(steps('alias pause = wait 300ms', 'pause'), [[{ verbs: ['wait'], durationMs: 300 }]]);
    assert.deepEqual(steps('alias up = scroll up', 'up'), [[{ verbs: ['scroll'], direction: 'up' }]]);
    assert.deepEqual(steps('alias next = swipe left', 'next "Photos"'), [[{ verbs: ['swipe'], direction: 'left', target: { text: 'Photos' } }]]);
    assert.deepEqual(steps('alias go = click then wait 300ms', 'go "X"'), [[{ verbs: ['click'], target: { text: 'X' } }, { verbs: ['wait'], durationMs: 300 }]]);
  });
  it('can refer to other aliases, but not to themselves', () => {
    assert.deepEqual(steps('alias a = click|tap\nalias b = a', 'b "X"'), [[{ verbs: ['click', 'tap'], target: { text: 'X' } }]]);
    assert.throws(() => steps('alias a = b\nalias b = a', 'a "X"'), /Circular alias/);
  });
});
