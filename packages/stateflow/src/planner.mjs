// Deterministic StateGraphIR test planners:
// - planSmart: all-transitions coverage reusing live return edges to minimize app resets
// - planAllPaths: all simple (cycle-free) paths up to maxDepth
// - planExplicit: named `flow` blocks
// - planFuzz + shrinkTrace: seeded Mulberry32 random walk + prefix/cycle trace shrinker

function buildAdjacency(ir, avoid = new Set()) {
  const out = new Map();
  for (const name of Object.keys(ir.states || {})) {
    out.set(name, []);
  }
  for (const tr of ir.transitions || []) {
    if (avoid.has(tr.id)) continue;
    if (!out.has(tr.from)) out.set(tr.from, []);
    out.get(tr.from).push(tr);
  }
  return out;
}

function computeReachable(ir, adj) {
  const entries = ir.entryStates && ir.entryStates.length > 0 ? ir.entryStates : Object.keys(ir.states || {}).slice(0, 1);
  const visitedStates = new Set(entries);
  const queue = [...entries];
  while (queue.length > 0) {
    const cur = queue.shift();
    for (const edge of adj.get(cur) || []) {
      if (!visitedStates.has(edge.to)) {
        visitedStates.add(edge.to);
        queue.push(edge.to);
      }
    }
  }
  const reachableTransitions = (ir.transitions || []).filter((tr) => visitedStates.has(tr.from));
  return { entries, reachableStates: visitedStates, reachableTransitions };
}

function bfsShortestPathToPredicate(startState, adj, predicate) {
  if (predicate(startState)) return [];
  const visited = new Set([startState]);
  const queue = [{ state: startState, path: [] }];
  while (queue.length > 0) {
    const { state, path } = queue.shift();
    for (const edge of adj.get(state) || []) {
      if (visited.has(edge.to)) continue;
      const nextPath = [...path, edge];
      if (predicate(edge.to)) return nextPath;
      visited.add(edge.to);
      queue.push({ state: edge.to, path: nextPath });
    }
  }
  return null;
}

function computeStats(ir, runs, reachableStates, reachableTransitions) {
  const coveredStates = new Set();
  const coveredTransitions = new Set();
  for (const run of runs) {
    coveredStates.add(run.entryState);
    for (const tr of run.transitions) {
      coveredStates.add(tr.from);
      coveredStates.add(tr.to);
      coveredTransitions.add(tr.id);
    }
  }
  return {
    totalStates: Object.keys(ir.states || {}).length,
    reachableStates: reachableStates.size,
    coveredStates: coveredStates.size,
    totalTransitions: (ir.transitions || []).length,
    reachableTransitions: reachableTransitions.length,
    coveredTransitions: coveredTransitions.size,
    resetCount: runs.length,
  };
}

/**
 * Coverage actually reached. Each pass is one viewport's runs, shaped like `{ entryState, transitions }`;
 * a state or transition counts only when every pass reached it.
 */
export function measureCoverage(ir, passes) {
  const { reachableStates, reachableTransitions } = computeReachable(ir, buildAdjacency(ir));
  const inEveryPass = (pick) => {
    const [first = new Set(), ...rest] = passes.map((runs) => new Set(runs.flatMap(pick)));
    return [...first].filter((item) => rest.every((set) => set.has(item))).length;
  };
  return {
    ...computeStats(ir, passes.flat(), reachableStates, reachableTransitions),
    coveredStates: inEveryPass((run) => [run.entryState, ...run.transitions.map((t) => t.to)]),
    coveredTransitions: inEveryPass((run) => run.transitions.map((t) => t.id)),
  };
}

/**
 * Default strategy: cover 100% of reachable states and transition variants
 * while following live return edges to minimize full app resets.
 *
 * To re-plan after a failed action, pass `resume`: transitions to `avoid`, transitions already
 * `covered`, entry states already `entered` or `brokenEntries`, and the number of runs so far.
 */
export function planSmart(ir, { resume = {} } = {}) {
  const { avoid = new Set(), covered = new Set(), entered = new Set(), brokenEntries = new Set(), runCount = 0 } = resume;
  const adj = buildAdjacency(ir, avoid);
  const { entries: allEntries, reachableStates, reachableTransitions } = computeReachable(ir, adj);
  const entries = allEntries.filter((e) => !brokenEntries.has(e));
  const unvisitedEdges = new Set(reachableTransitions.map((t) => t.id).filter((id) => !covered.has(id) && !avoid.has(id)));
  const unvisitedEntries = new Set(entries.filter((e) => !entered.has(e)));
  const runs = [];

  const hasUnvisitedOutgoing = (state) => (adj.get(state) || []).some((e) => unvisitedEdges.has(e.id));

  while (unvisitedEdges.size > 0 || unvisitedEntries.size > 0) {
    // Pick an entry state that is either unvisited or can reach an unvisited edge
    let startEntry = null;
    for (const e of entries) {
      if (unvisitedEntries.has(e)) {
        startEntry = e;
        break;
      }
    }
    if (!startEntry) {
      for (const e of entries) {
        if (bfsShortestPathToPredicate(e, adj, hasUnvisitedOutgoing) !== null) {
          startEntry = e;
          break;
        }
      }
    }
    if (!startEntry) break;

    unvisitedEntries.delete(startEntry);
    let cur = startEntry;
    const transitions = [];

    while (unvisitedEdges.size > 0) {
      // 1. Greedy step: prefer an unvisited outgoing edge directly from `cur`
      const direct = (adj.get(cur) || []).find((e) => unvisitedEdges.has(e.id));
      if (direct) {
        unvisitedEdges.delete(direct.id);
        unvisitedEntries.delete(direct.to);
        transitions.push(direct);
        cur = direct.to;
        continue;
      }

      // 2. Otherwise, BFS along live transitions to the closest state with an unvisited edge
      const bridge = bfsShortestPathToPredicate(cur, adj, hasUnvisitedOutgoing);
      if (!bridge) {
        // Dead-end (terminal state) — close this run and reset from entry for remaining edges
        break;
      }
      for (const stepEdge of bridge) {
        unvisitedEdges.delete(stepEdge.id);
        unvisitedEntries.delete(stepEdge.to);
        transitions.push(stepEdge);
        cur = stepEdge.to;
      }
    }

    runs.push({
      name: `smart-${runCount + runs.length + 1}`,
      entryState: startEntry,
      transitions,
    });
  }

  return {
    strategy: 'smart',
    runs,
    stats: computeStats(ir, runs, reachableStates, reachableTransitions),
  };
}

/**
 * Enumerate all simple (cycle-free) paths from entry states up to maxDepth.
 */
export function planAllPaths(ir, options = {}) {
  const maxDepth = options.maxDepth ?? 12;
  const maxPaths = options.maxPaths ?? 200;
  const adj = buildAdjacency(ir);
  const { entries, reachableStates, reachableTransitions } = computeReachable(ir, adj);
  const runs = [];

  for (const entry of entries) {
    const dfs = (cur, visited, pathEdges) => {
      if (runs.length >= maxPaths) return;
      const nextEdges = (adj.get(cur) || []).filter((e) => !visited.has(e.to));
      if (nextEdges.length === 0 || pathEdges.length >= maxDepth) {
        runs.push({
          name: `path-${runs.length + 1}`,
          entryState: entry,
          transitions: pathEdges.slice(),
        });
        return;
      }
      for (const edge of nextEdges) {
        if (runs.length >= maxPaths) break;
        visited.add(edge.to);
        pathEdges.push(edge);
        dfs(edge.to, visited, pathEdges);
        pathEdges.pop();
        visited.delete(edge.to);
      }
    };
    dfs(entry, new Set([entry]), []);
  }

  return {
    strategy: 'all-paths',
    runs,
    stats: computeStats(ir, runs, reachableStates, reachableTransitions),
  };
}

/**
 * Compile explicit named `flow` blocks from the spec into ordered runs.
 */
export function planExplicit(ir, options = {}) {
  const adj = buildAdjacency(ir);
  const { reachableStates, reachableTransitions } = computeReachable(ir, adj);
  const allFlows = ir.flows || [];
  const selected = options.flowName ? allFlows.filter((f) => f.name === options.flowName) : allFlows;

  if (options.flowName && selected.length === 0) {
    throw new Error(`Flow "${options.flowName}" not found in spec "${ir.app}"`);
  }

  // Zero runs would pass without testing anything.
  if (selected.length === 0) throw new Error(`Spec "${ir.app}" has no flows, which the "explicit" strategy needs`);

  const runs = [];
  for (const flow of selected) {
    if (!flow.states || flow.states.length === 0) continue;
    const transitions = [];
    for (let i = 0; i < flow.states.length - 1; i++) {
      const from = flow.states[i];
      const to = flow.states[i + 1];
      const edge = (adj.get(from) || []).find((e) => e.to === to);
      if (!edge) {
        throw new Error(`Flow "${flow.name}" has no transition from "${from}" to "${to}"`);
      }
      transitions.push(edge);
    }
    runs.push({
      name: `flow:${flow.name}`,
      entryState: flow.states[0],
      transitions,
    });
  }

  return {
    strategy: 'explicit',
    runs,
    stats: computeStats(ir, runs, reachableStates, reachableTransitions),
  };
}

function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Deterministic seeded random walk across valid outgoing transitions.
 */
export function planFuzz(ir, options = {}) {
  const totalSteps = typeof options.steps === 'number' && options.steps > 0 ? Math.floor(options.steps) : 25;
  const seed = typeof options.seed === 'number' ? options.seed : 42;
  const rng = mulberry32(seed);
  const adj = buildAdjacency(ir);
  const { entries, reachableStates, reachableTransitions } = computeReachable(ir, adj);

  // Starting where no action leads on would use up no steps.
  const starts = entries.filter((e) => (adj.get(e) || []).length > 0);
  const runs = [];
  let remaining = totalSteps;

  if (entries.length > 0 && reachableTransitions.length === 0) {
    runs.push({ name: 'fuzz-1', entryState: entries[0], transitions: [] });
  } else {
    while (remaining > 0 && starts.length > 0) {
      const entry = starts[Math.floor(rng() * starts.length)];
      let cur = entry;
      const transitions = [];

      while (remaining > 0) {
        const outgoing = adj.get(cur) || [];
        if (outgoing.length === 0) break;
        const pick = outgoing[Math.floor(rng() * outgoing.length)];
        transitions.push(pick);
        cur = pick.to;
        remaining--;
      }

      runs.push({
        name: `fuzz-${runs.length + 1}`,
        entryState: entry,
        transitions,
      });
    }
  }

  return {
    strategy: 'fuzz',
    seed,
    runs,
    stats: computeStats(ir, runs, reachableStates, reachableTransitions),
  };
}

/**
 * Shrink a failing run ({ entryState, transitions }) to a minimal failing sequence
 * via (1) prefix binary search and (2) state-cycle elimination.
 */
export async function shrinkTrace(failingRun, isFailing) {
  const originalLength = failingRun.transitions.length;
  let current = failingRun.transitions.slice();
  let attempts = 0;

  // 1. Binary search for shortest failing prefix
  let lo = 0;
  let hi = current.length;
  while (lo < hi) {
    const mid = Math.floor((lo + hi) / 2);
    attempts++;
    const candidate = { ...failingRun, transitions: current.slice(0, mid) };
    if (await isFailing(candidate)) {
      hi = mid;
    } else {
      lo = mid + 1;
    }
  }
  current = current.slice(0, lo);

  // 2. Repeatedly eliminate any state cycle (sub-loop where state[i] === state[j])
  let improved = true;
  while (improved && current.length > 1) {
    improved = false;
    // Build state sequence: [entryState, t0.to, t1.to, ..., t_{n-1}.to]
    const states = [failingRun.entryState, ...current.map((t) => t.to)];

    outer: for (let i = 0; i < states.length; i++) {
      // Try removing the largest cycle first for faster shrinking
      for (let j = states.length - 1; j > i; j--) {
        if (states[i] !== states[j]) continue;
        const spliced = [...current.slice(0, i), ...current.slice(j)];
        attempts++;
        if (await isFailing({ ...failingRun, transitions: spliced })) {
          current = spliced;
          improved = true;
          break outer;
        }
      }
    }
  }

  return {
    originalLength,
    shrunkLength: current.length,
    attempts,
    run: {
      ...failingRun,
      name: `${failingRun.name || 'trace'}:shrunk`,
      transitions: current,
    },
  };
}

export function planExecution(ir, options = {}) {
  const strategy = options.strategy || 'smart';
  if (strategy === 'smart') return planSmart(ir);
  if (strategy === 'all-paths') return planAllPaths(ir, options);
  if (strategy === 'explicit') return planExplicit(ir, options);
  if (strategy === 'fuzz') return planFuzz(ir, options);
  throw new Error(`Unknown planning strategy "${strategy}" (expected smart, all-paths, explicit, or fuzz)`);
}
