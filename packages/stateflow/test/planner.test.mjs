import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { parseStateflow, planAllPaths, planExecution, planExplicit, planFuzz, planSmart, shrinkTrace } from '../src/index.mjs';

const STRONGLY_CONNECTED_SPEC = `
app Checkout @ 1280, 390
state Idle (open "/checkout"):
  -> click|tap "Actions"        => MenuOpen
  -> click|tap "Expand details" => DetailsOpen
state MenuOpen:
  -> press Escape | click outside => Idle
  -> click|tap "Delete"           => ConfirmDelete
state ConfirmDelete:
  -> click|tap "Cancel"           => Idle
state DetailsOpen:
  -> click|tap "Actions"          => DetailsAndMenu
  -> click|tap "Collapse"         => Idle
state DetailsAndMenu:
  -> press Escape                 => DetailsOpen

flow details_menu:
  Idle -> DetailsOpen -> DetailsAndMenu
`;

const WITH_DEAD_END_SPEC = `
app Shop @ 390
state Home (open "/"):
  -> click "Buy" => Success
  -> click "Help" => HelpModal
state Success:
  see "Thank you"
state HelpModal:
  -> press Escape => Home
`;

describe('Graph Planners (smart, all-paths, explicit, fuzz + shrinking)', () => {
  it('planSmart covers 100% of reachable states & transition variants in 1 run when strongly connected', () => {
    const ir = parseStateflow(STRONGLY_CONNECTED_SPEC);
    const plan = planSmart(ir);

    assert.equal(plan.strategy, 'smart');
    assert.equal(plan.stats.coveredStates, plan.stats.reachableStates);
    assert.equal(plan.stats.coveredTransitions, plan.stats.reachableTransitions);
    assert.equal(plan.stats.coveredTransitions, 9); // all 9 edges including both `press Escape` and `click outside`
    // Strongly connected -> zero extra resets needed!
    assert.equal(plan.stats.resetCount, 1);
  });

  it('planSmart resets only when forced by a terminal dead-end state', () => {
    const ir = parseStateflow(WITH_DEAD_END_SPEC);
    const plan = planSmart(ir);

    assert.equal(plan.stats.coveredStates, 3);
    assert.equal(plan.stats.coveredTransitions, 3);
    assert.equal(plan.stats.resetCount, 2); // Home -> Success (dead end), then reset Home -> HelpModal -> Home
  });

  it('planAllPaths enumerates all cycle-free simple paths and respects maxDepth', () => {
    const ir = parseStateflow(STRONGLY_CONNECTED_SPEC);
    const all = planAllPaths(ir);
    assert.ok(all.runs.length >= 2);
    // Every path must be cycle-free (no repeated state inside a single run)
    for (const run of all.runs) {
      const states = [run.entryState, ...run.transitions.map((t) => t.to)];
      assert.equal(new Set(states).size, states.length, `Cycle detected in all-paths run: ${states.join(' -> ')}`);
    }

    const shallow = planAllPaths(ir, { maxDepth: 1 });
    assert.ok(shallow.runs.every((r) => r.transitions.length <= 1));
  });

  it('planExplicit compiles named flows and rejects unknown flow names', () => {
    const ir = parseStateflow(STRONGLY_CONNECTED_SPEC);
    const plan = planExplicit(ir, { flowName: 'details_menu' });
    assert.equal(plan.runs.length, 1);
    assert.equal(plan.runs[0].entryState, 'Idle');
    assert.deepEqual(
      plan.runs[0].transitions.map((t) => `${t.from}->${t.to}`),
      ['Idle->DetailsOpen', 'DetailsOpen->DetailsAndMenu'],
    );
    assert.throws(() => planExplicit(ir, { flowName: 'nonexistent' }), /not found/);
  });

  it('planFuzz is deterministically seeded and shrinkTrace reduces a long cyclic trace to minimal repro', async () => {
    const ir = parseStateflow(STRONGLY_CONNECTED_SPEC);
    const f1 = planFuzz(ir, { steps: 30, seed: 1337 });
    const f2 = planFuzz(ir, { steps: 30, seed: 1337 });
    const f3 = planFuzz(ir, { steps: 30, seed: 9999 });

    assert.deepEqual(
      f1.runs[0].transitions.map((t) => t.id),
      f2.runs[0].transitions.map((t) => t.id),
    );
    assert.notDeepEqual(
      f1.runs[0].transitions.map((t) => t.id),
      f3.runs[0].transitions.map((t) => t.id),
    );

    // Construct a noisy 10-step cyclic trace that visits DetailsAndMenu only after unnecessary loops & trailing steps
    const byKey = (from, to) => ir.transitions.find((t) => t.from === from && t.to === to);
    const noisyRun = {
      name: 'fuzz-noisy',
      entryState: 'Idle',
      transitions: [
        byKey('Idle', 'MenuOpen'),
        byKey('MenuOpen', 'ConfirmDelete'),
        byKey('ConfirmDelete', 'Idle'), // useless cycle 1
        byKey('Idle', 'MenuOpen'),
        byKey('MenuOpen', 'Idle'), // useless cycle 2
        byKey('Idle', 'DetailsOpen'),
        byKey('DetailsOpen', 'DetailsAndMenu'), // <-- BUG triggered here!
        byKey('DetailsAndMenu', 'DetailsOpen'), // trailing steps
        byKey('DetailsOpen', 'Idle'),
      ],
    };

    const shrunk = await shrinkTrace(noisyRun, async (candidate) =>
      candidate.transitions.some((t) => t.to === 'DetailsAndMenu'),
    );
    assert.equal(shrunk.originalLength, 9);
    assert.equal(shrunk.shrunkLength, 2);
    assert.deepEqual(
      shrunk.run.transitions.map((t) => `${t.from}->${t.to}`),
      ['Idle->DetailsOpen', 'DetailsOpen->DetailsAndMenu'],
    );
  });
});

describe('Plans that would test nothing', () => {
  it('explicit needs a flow', () => {
    assert.throws(() => planExecution(parseStateflow('app T\nstate A:\n  see "x"\n'), { strategy: 'explicit' }), /has no flows/);
  });
  it('fuzz never starts where no action leads on', () => {
    const ir = parseStateflow('app T\nstate End (open "/e"):\n  see "x"\nstate A (open "/a"):\n  -> click "x" => A\n');
    for (let seed = 0; seed < 30; seed++) {
      const { runs } = planExecution(ir, { strategy: 'fuzz', steps: 25, seed });
      assert.equal(runs.reduce((sum, r) => sum + r.transitions.length, 0), 25, `seed ${seed}`);
    }
  });
});
