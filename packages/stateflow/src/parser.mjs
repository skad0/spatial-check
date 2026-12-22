// Zero-dependency Stateflow (.ui) DSL parser, alias/multi-trigger expander, and static validator.
// Compiles human-readable .ui specs into canonical JSON StateGraphIR (irVersion: 1).

import fs from 'node:fs';
import path from 'node:path';

export class StateflowSyntaxError extends Error {
  constructor(message, line, column = 1, sourceLine = '') {
    super(`Line ${line}:${column}: ${message}${sourceLine ? `\n  > ${sourceLine}` : ''}`);
    this.name = 'StateflowSyntaxError';
    this.line = line;
    this.column = column;
    this.sourceLine = sourceLine;
  }
}

const LAYOUT_RULE_MAP = {
  __proto__: null, // `layout: constructor` is not a rule
  'no-overflow': 'HORIZONTAL_OVERFLOW',
  'no overflow': 'HORIZONTAL_OVERFLOW',
  'horizontal-overflow': 'HORIZONTAL_OVERFLOW',
  'no-overlap': 'UNINTENDED_OVERLAP',
  'no overlap': 'UNINTENDED_OVERLAP',
  'no-clip': 'CONTAINER_CLIP',
  'no clip': 'CONTAINER_CLIP',
  'no-popover-clip': 'POPOVER_CLIP',
  'no popover-clip': 'POPOVER_CLIP',
  'symmetric-peers': 'PEER_ASYMMETRY',
  'peer-symmetry': 'PEER_ASYMMETRY',
  'no-grid-crush': 'GRID_ROW_CRUSH',
  'no grid-crush': 'GRID_ROW_CRUSH',
  'no-hidden-text': 'TEXT_OCCLUDED',
  'no hidden-text': 'TEXT_OCCLUDED',
  'no-broken-words': 'BROKEN_WORD',
  'no broken-words': 'BROKEN_WORD',
  'no-collapsed-sections': 'SECTION_COLLAPSE',
  'no collapsed-sections': 'SECTION_COLLAPSE',
};

const ALL_LAYOUT_RULES = [
  'HORIZONTAL_OVERFLOW',
  'UNINTENDED_OVERLAP',
  'CONTAINER_CLIP',
  'POPOVER_CLIP',
  'PEER_ASYMMETRY',
  'GRID_ROW_CRUSH',
  'TEXT_OCCLUDED',
  'BROKEN_WORD',
  'SECTION_COLLAPSE',
];

const DIFF_RULE_MAP = {
  __proto__: null,
  alignment: 'ALIGNMENT_DRIFT',
  'alignment-drift': 'ALIGNMENT_DRIFT',
  gaps: 'GAP_COLLAPSE',
  gap: 'GAP_COLLAPSE',
  'gap-collapse': 'GAP_COLLAPSE',
  overlap: 'OVERLAP',
  clip: 'CONTAINER_CLIP',
  overflow: 'BREAKPOINT_OVERFLOW',
  peers: 'PEER_ASYMMETRY',
  grid: 'GRID_ROW_CRUSH',
  sections: 'SECTION_COLLAPSE',
};

const ALL_DIFF_RULES = [
  'OVERLAP',
  'GAP_COLLAPSE',
  'ALIGNMENT_DRIFT',
  'CONTAINER_CLIP',
  'GRID_ROW_CRUSH',
  'PEER_ASYMMETRY',
  'BREAKPOINT_OVERFLOW',
  'SECTION_COLLAPSE',
];

const KNOWN_ROLES = new Set([
  'button',
  'link',
  'heading',
  'menu',
  'menuitem',
  'dialog',
  'listbox',
  'tooltip',
  'textbox',
  'input',
  'checkbox',
  'radio',
  'tab',
  'list',
  'listitem',
  'img',
  'banner',
  'navigation',
  'main',
  'form',
  'alert',
  'alertdialog',
  'article',
  'cell',
  'columnheader',
  'combobox',
  'complementary',
  'contentinfo',
  'figure',
  'grid',
  'gridcell',
  'group',
  'log',
  'menubar',
  'menuitemcheckbox',
  'menuitemradio',
  'option',
  'progressbar',
  'radiogroup',
  'region',
  'row',
  'rowheader',
  'search',
  'searchbox',
  'slider',
  'spinbutton',
  'status',
  'switch',
  'table',
  'tablist',
  'tabpanel',
  'text',
  'timer',
  'toolbar',
  'tree',
  'treeitem',
]);

const QUOTED_RE = /^(?:"(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*')$/;
const SCROLL_DIRECTIONS = new Set(['up', 'down', 'left', 'right']);
/** These take an operand of their own, so `click|press Enter` cannot mean what it says. */
const UNCOMBINABLE_VERBS = new Set(['open', 'press', 'wait', 'swipe', 'scroll']);
const TARGET_REQUIRED_VERBS = new Set(['click', 'double-click', 'tap', 'hover', 'fill', 'clear', 'select']);
// IRs whose `always` block (own or imported) names layout rules explicitly, so importers can inherit them.
const explicitLayoutIrs = new WeakSet();

const KNOWN_VERBS = new Set([
  'open',
  'click',
  'double-click',
  'tap',
  'fill',
  'clear',
  'select',
  'press',
  'hover',
  'swipe',
  'scroll',
  'wait',
]);

/** Index just past the string or regex that starts at `i`, or `i` when none does. */
function skipLiteral(str, i) {
  const open = str[i];
  const isRegex = open === '/' && (i === 0 || /[\s,]/.test(str[i - 1]));
  if (open !== '"' && open !== "'" && !isRegex) return i;
  let inClass = false; // `/` does not end a regex inside [...]
  for (let k = i + 1; k < str.length; k++) {
    if (str[k] === '\\') k++;
    else if (isRegex && str[k] === '[') inClass = true;
    else if (isRegex && str[k] === ']') inClass = false;
    else if (str[k] === open && !inClass) return k + 1;
  }
  return str.length;
}

function stripComment(rawLine) {
  for (let i = 0; i < rawLine.length; ) {
    const end = skipLiteral(rawLine, i);
    if (end > i) i = end;
    else if (rawLine[i] === '#') return rawLine.slice(0, i);
    else i++;
  }
  return rawLine;
}

function splitTopLevel(str, delimiter) {
  const parts = [];
  let cur = '';
  let depthBracket = 0;
  let depthParen = 0;

  for (let i = 0; i < str.length; i++) {
    const ch = str[i];
    const end = skipLiteral(str, i);
    if (end > i) {
      cur += str.slice(i, end);
      i = end - 1;
      continue;
    }
    if (ch === '[') depthBracket++;
    else if (ch === ']') depthBracket = Math.max(0, depthBracket - 1);
    else if (ch === '(') depthParen++;
    else if (ch === ')') depthParen = Math.max(0, depthParen - 1);

    if (depthBracket === 0 && depthParen === 0) {
      if (typeof delimiter === 'string' && str.slice(i, i + delimiter.length) === delimiter) {
        parts.push(cur.trim());
        cur = '';
        i += delimiter.length - 1;
        continue;
      }
      if (delimiter instanceof RegExp) {
        const slice = str.slice(i);
        const m = delimiter.exec(slice);
        if (m && m.index === 0) {
          parts.push(cur.trim());
          cur = '';
          i += m[0].length - 1;
          continue;
        }
      }
    }
    cur += ch;
  }
  if (cur.trim().length > 0 || parts.length > 0) {
    parts.push(cur.trim());
  }
  return parts.filter(Boolean);
}

function unquote(str, lineNum, sourceLine) {
  const s = str.trim();
  // The whole of it must be one string: `"Edit" "Delete"` with a comma missing would match nothing.
  if (QUOTED_RE.test(s)) return s.slice(1, -1).replace(/\\(["'\\])/g, '$1');
  throw new StateflowSyntaxError(`Expected one quoted string, got ${s}`, lineNum, 1, sourceLine);
}

/** Text to look for. Nothing matches an empty one, so `not see ""` would always pass. */
function unquoteText(str, lineNum, sourceLine) {
  const text = unquote(str, lineNum, sourceLine);
  if (!text.trim()) throw new StateflowSyntaxError('Text to look for must not be empty', lineNum, 1, sourceLine);
  return text;
}

function parseValueLiteral(str, lineNum, sourceLine) {
  const s = str.trim();
  if (/^["']/.test(s)) return unquote(s, lineNum, sourceLine);
  if (s === 'true') return true;
  if (s === 'false') return false;
  if (s === 'null') return null;
  if (/^-?\d+(\.\d+)?$/.test(s)) return Number(s);
  return s;
}

function parseHookArgs(argStr, lineNum, sourceLine) {
  const trimmed = argStr.trim();
  if (!trimmed) return {};
  const parts = splitTopLevel(trimmed, ',');
  const named = {};
  const positional = [];
  for (const p of parts) {
    const colonIdx = p.indexOf(':');
    if (colonIdx > 0 && /^[a-zA-Z_][a-zA-Z0-9_-]*$/.test(p.slice(0, colonIdx).trim())) {
      const k = p.slice(0, colonIdx).trim();
      named[k] = parseValueLiteral(p.slice(colonIdx + 1), lineNum, sourceLine);
    } else {
      positional.push(parseValueLiteral(p, lineNum, sourceLine));
    }
  }
  if (positional.length > 0 && Object.keys(named).length === 0) return { _args: positional };
  if (positional.length > 0) named._args = positional;
  return named;
}

function parseTarget(raw, lineNum, sourceLine, { requireQuoted = false } = {}) {
  const s = raw.trim();
  if (!s) return null;
  if (s === 'outside') {
    if (requireQuoted) throw new StateflowSyntaxError('"outside" is a place to click, not something to see', lineNum, 1, sourceLine);
    return { kind: 'outside' };
  }

  // role ["item1", "item2"]
  const listMatch = /^([a-z][a-z0-9-]*)\s+\[([\s\S]*)\]$/.exec(s);
  if (listMatch && KNOWN_ROLES.has(listMatch[1])) {
    const items = splitTopLevel(listMatch[2], ',').map((it) => unquoteText(it, lineNum, sourceLine));
    return { role: listMatch[1], items };
  }

  // role "name"
  const roleNameMatch = /^([a-z][a-z0-9-]*)\s+("(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*')$/.exec(s);
  if (roleNameMatch && KNOWN_ROLES.has(roleNameMatch[1])) {
    return { role: roleNameMatch[1], name: unquoteText(roleNameMatch[2], lineNum, sourceLine) };
  }

  // Quoted plain text
  if (QUOTED_RE.test(s)) {
    return { text: unquoteText(s, lineNum, sourceLine) };
  }

  // A target that can never match must not parse: `not see <typo>` would always pass.
  const unknownRole = /^([A-Za-z][A-Za-z0-9-]*)\s*(?:["'[])/.exec(s);
  if (unknownRole && !KNOWN_ROLES.has(unknownRole[1])) {
    throw new StateflowSyntaxError(`Unknown role "${unknownRole[1]}" in target ${s}`, lineNum, 1, sourceLine);
  }
  if (requireQuoted || unknownRole || /^["']/.test(s)) {
    throw new StateflowSyntaxError(
      `Invalid target ${s} — use "text", role "name", or role ["item", ...]`,
      lineNum,
      1,
      sourceLine,
    );
  }

  // Bare token used as action text (e.g. `click Save`)
  return { raw: s };
}

function parseSingleActionStep(rawStep, lineNum, sourceLine) {
  const s = rawStep.trim();
  if (!s) {
    throw new StateflowSyntaxError('Empty action step', lineNum, 1, sourceLine);
  }

  // `use SetupName`
  const useMatch = /^use\s+([A-Za-z_][A-Za-z0-9_-]*)$/.exec(s);
  if (useMatch) {
    return { kind: 'use', setup: useMatch[1] };
  }

  // `do hookName(arg: val)`
  const doMatch = /^do\s+([A-Za-z_][A-Za-z0-9_.-]*)\s*(?:\(([\s\S]*)\))?$/.exec(s);
  if (doMatch) {
    return { kind: 'hook', hook: doMatch[1], args: parseHookArgs(doMatch[2] || '', lineNum, sourceLine) };
  }

  // Split leading verb_combo (e.g. `click|tap`, `double-click`, `activate`, `fill`) from remainder
  const headMatch = /^([A-Za-z][A-Za-z0-9_-]*(?:\|[A-Za-z][A-Za-z0-9_-]*)*)(?:\s+([\s\S]+))?$/.exec(s);
  if (!headMatch) {
    throw new StateflowSyntaxError(`Invalid action syntax "${s}"`, lineNum, 1, sourceLine);
  }
  const verbs = headMatch[1].split('|').map((v) => v.trim());
  const rest = (headMatch[2] || '').trim();

  // `swipe left on "Carousel"`
  if (verbs.length === 1 && verbs[0] === 'swipe') {
    const sw = /^(left|right|up|down)(?:\s+on\s+([\s\S]+))?$/i.exec(rest);
    if (!sw) {
      throw new StateflowSyntaxError(`Expected swipe direction (left|right|up|down), got "${rest}"`, lineNum, 1, sourceLine);
    }
    return {
      kind: 'action',
      verbs: ['swipe'],
      direction: sw[1].toLowerCase(),
      ...(sw[2] ? { target: parseTarget(sw[2], lineNum, sourceLine) } : {}),
    };
  }

  // `scroll down` or `scroll to "Footer"`
  if (verbs.length === 1 && verbs[0] === 'scroll') {
    const toM = /^to\s+([\s\S]+)$/i.exec(rest);
    if (toM) {
      return { kind: 'action', verbs: ['scroll'], target: parseTarget(toM[1], lineNum, sourceLine) };
    }
    const direction = (rest || 'down').toLowerCase();
    if (!SCROLL_DIRECTIONS.has(direction)) {
      throw new StateflowSyntaxError(`Expected scroll direction (up|down|left|right) or \`to <target>\`, got "${rest}"`, lineNum, 1, sourceLine);
    }
    return { kind: 'action', verbs: ['scroll'], direction };
  }

  // `fill "Target" = "Value"` or `select "Country" = "Canada"`
  const eqParts = splitTopLevel(rest, '=');
  if (eqParts.length === 2) {
    return {
      kind: 'action',
      verbs,
      target: parseTarget(eqParts[0], lineNum, sourceLine),
      value: parseValueLiteral(eqParts[1], lineNum, sourceLine),
    };
  }

  // `press Escape` or `press "Meta+K"`
  if (verbs.length === 1 && verbs[0] === 'press') {
    if (!rest) throw new StateflowSyntaxError('press requires a key name', lineNum, 1, sourceLine);
    const key = (rest.startsWith('"') || rest.startsWith("'")) ? unquote(rest, lineNum, sourceLine) : rest;
    return { kind: 'action', verbs: ['press'], key };
  }

  // `open "/checkout"`
  if (verbs.length === 1 && verbs[0] === 'open') {
    return { kind: 'action', verbs: ['open'], url: unquote(rest, lineNum, sourceLine) };
  }

  // `wait 300ms`, `wait 2s` or `wait "Order summary"`
  if (verbs.length === 1 && verbs[0] === 'wait') {
    const durM = /^(\d+(?:\.\d+)?)\s*(ms|s)$/i.exec(rest);
    if (durM) {
      const scale = durM[2].toLowerCase() === 's' ? 1000 : 1;
      return { kind: 'action', verbs: ['wait'], durationMs: Math.round(Number(durM[1]) * scale) };
    }
    if (!rest) throw new StateflowSyntaxError('wait requires a duration (300ms, 2s) or a target', lineNum, 1, sourceLine);
    return { kind: 'action', verbs: ['wait'], target: parseTarget(rest, lineNum, sourceLine, { requireQuoted: true }) };
  }

  return {
    kind: 'action',
    verbs,
    ...(rest ? { target: parseTarget(rest, lineNum, sourceLine) } : {}),
  };
}

function parseTriggerBranches(rawExpr, lineNum, sourceLine) {
  // Split top-level ` | ` (spaced pipe) into distinct trigger disjunction branches,
  // while preserving inline tight `click|tap` verb combos inside each branch!
  const branches = splitTopLevel(rawExpr, /\s+\|\s+/);
  return branches.map((branch) => {
    const chainParts = splitTopLevel(branch, /\s+then\s+/i);
    const steps = chainParts.map((p) => parseSingleActionStep(p, lineNum, sourceLine));
    return { raw: branch, steps };
  });
}

export function formatStepLabel(step) {
  if (step.kind === 'use') return `use ${step.setup}`;
  if (step.kind === 'hook') return `do ${step.hook}()`;
  const verbStr = (step.verbs || []).join('|');
  if (step.url) return `${verbStr} "${step.url}"`;
  if (step.key) return `${verbStr} ${step.key}`;
  if (step.durationMs) return `${verbStr} ${step.durationMs}ms`;
  const tgt = step.target
    ? step.target.kind === 'outside'
      ? 'outside'
      : step.target.role && step.target.name
        ? `${step.target.role} "${step.target.name}"`
        : step.target.text
          ? `"${step.target.text}"`
          : step.target.raw || ''
    : '';
  const dir = step.direction ? `${step.direction}${tgt ? ' on ' : ''}` : '';
  const val = step.value !== undefined ? ` = ${JSON.stringify(step.value)}` : '';
  return [verbStr, dir + tgt].filter(Boolean).join(' ') + val;
}

/** `click|tap` and nothing more, so the target and value come from where the alias is used. */
const isBareVerb = (step) =>
  step.kind === 'action' && ['target', 'key', 'url', 'durationMs', 'direction', 'value'].every((field) => step[field] === undefined);

function expandStepWithAliases(step, aliases, visitedAliases = new Set()) {
  if (step.kind !== 'action' || !Array.isArray(step.verbs)) return [[step]];

  // Single verb matching a defined alias (e.g. `activate "Expand"` or `confirm "Apply"`)
  if (step.verbs.length === 1 && aliases.has(step.verbs[0])) {
    const aliasName = step.verbs[0];
    if (visitedAliases.has(aliasName)) {
      throw new Error(`Circular alias reference: ${aliasName}`);
    }
    const nextVisited = new Set(visitedAliases);
    nextVisited.add(aliasName);
    const aliasDef = aliases.get(aliasName);

    // Check if ALL branches in alias are pure verb-only actions (like `click | tap`)
    // -> collapse cleanly into a single multi-verb step `{ verbs: ['click', 'tap'], target: step.target }`
    // unless branches include distinct full actions like `press Enter`!
    const allPureVerbs = aliasDef.branches.every(
      ({ steps: [only, ...more] }) =>
        more.length === 0 && isBareVerb(only) && !(only.verbs.length === 1 && only.verbs[0] !== aliasName && aliases.has(only.verbs[0])),
    );
    if (allPureVerbs) {
      const mergedVerbs = [];
      for (const b of aliasDef.branches) {
        for (const v of b.steps[0].verbs) {
          if (!mergedVerbs.includes(v)) mergedVerbs.push(v);
        }
      }
      return [[{ ...step, verbs: mergedVerbs, alias: aliasName }]];
    }

    // Mixed alias (e.g. `alias confirm = click | tap | press Enter`):
    // Expand into branch variants! Pure verb branches inherit `step.target`; full action branches (like `press Enter`) run as-is.
    const expandedVariants = [];
    for (const branch of aliasDef.branches) {
      const boundSteps = branch.steps.map((bs) => {
        if (bs.verbs?.[0] === 'swipe' && !bs.target && step.target) return { ...bs, target: step.target };
        if (isBareVerb(bs) && step.target) {
          return { ...bs, target: step.target, ...(step.value !== undefined ? { value: step.value } : {}) };
        }
        return structuredClone(bs);
      });
      // Recursively expand any nested aliases
      let acc = [[]];
      for (const bs of boundSteps) {
        const sub = expandStepWithAliases(bs, aliases, nextVisited);
        const nextAcc = [];
        for (const prefix of acc) {
          for (const suffix of sub) {
            nextAcc.push([...prefix, ...suffix]);
          }
        }
        acc = nextAcc;
      }
      expandedVariants.push(...acc);
    }
    return expandedVariants;
  }

  return [[step]];
}

function expandBranchWithAliases(branch, aliases) {
  let chains = [[]];
  for (const step of branch.steps) {
    const variants = expandStepWithAliases(step, aliases);
    const nextChains = [];
    for (const prefix of chains) {
      for (const suffix of variants) {
        nextChains.push([...prefix, ...suffix]);
      }
    }
    chains = nextChains;
  }
  return chains;
}

function expandSequenceWithAliases(steps, aliases) {
  // Entry/setup sequences are not graph edges, so a mixed alias resolves to its first variant.
  return steps.flatMap((step) => expandStepWithAliases(step, aliases)[0]);
}

function namesLayoutRules(text) {
  if (/^forbid\b/i.test(text)) return false;
  return splitTopLevel(text, ',').some((part) => /^layout\s*:/i.test(part) || part.toLowerCase() in LAYOUT_RULE_MAP);
}

function applyInvariantLine(targetObj, lineText, lineNum, sourceLine) {
  const s = lineText.trim();
  if (!s) return;

  // `layout: no-overflow, no-overlap, ...`
  const layoutM = /^layout\s*:\s*([\s\S]+)$/i.exec(s);
  if (layoutM) {
    const tokens = splitTopLevel(layoutM[1], ',');
    const rules = new Set(targetObj.layoutRules || []);
    for (let i = 0; i < tokens.length; i++) {
      const tok = tokens[i];
      const low = tok.toLowerCase();
      if (/^(?:tap\s*>=|min-tap\s*:|forbid\b)/i.test(tok)) {
        // `layout: strict, tap >= 24px, forbid /a/, /b/` — the remaining clauses are not layout rules.
        applyInvariantLine(targetObj, tokens.slice(i).join(', '), lineNum, sourceLine);
        break;
      }
      if (low === 'strict' || low === 'all') {
        for (const r of ALL_LAYOUT_RULES) rules.add(r);
      } else if (low === 'none') {
        rules.clear();
      } else if (LAYOUT_RULE_MAP[low]) {
        rules.add(LAYOUT_RULE_MAP[low]);
      } else {
        throw new StateflowSyntaxError(`Unknown layout rule "${tok}"`, lineNum, 1, sourceLine);
      }
    }
    targetObj.layoutRules = [...rules];
    return;
  }

  // `tap >= 24px` or `min-tap: 24px`
  const tapM = /^(?:tap\s*>=\s*|min-tap\s*:\s*)(\d+(?:\.\d+)?)\s*(?:px)?$/i.exec(s);
  if (tapM) {
    targetObj.minTargetPx = Number(tapM[1]);
    return;
  }

  // `forbid /regex/flags` or `forbid "literal"` (supports comma-separated list)
  const forbidM = /^forbid\s*:?\s+([\s\S]+)$/i.exec(s);
  if (forbidM) {
    targetObj.forbiddenText = targetObj.forbiddenText || [];
    for (const item of splitTopLevel(forbidM[1], ',')) {
      const rxM = /^\/([\s\S]+)\/([gimsuy]*)$/.exec(item);
      if (rxM) {
        try {
          new RegExp(rxM[1], rxM[2]);
        } catch (err) {
          throw new StateflowSyntaxError(`Invalid pattern ${item} (${err.message})`, lineNum, 1, sourceLine);
        }
        targetObj.forbiddenText.push({ pattern: rxM[1], flags: rxM[2] });
      } else if (/^["']/.test(item)) {
        targetObj.forbiddenText.push({ literal: unquoteText(item, lineNum, sourceLine) });
      } else {
        throw new StateflowSyntaxError(`Invalid forbidden text ${item} — use /pattern/flags or "text"`, lineNum, 1, sourceLine);
      }
    }
    return;
  }

  // Inline comma-separated mix on a single line (e.g. `no overflow, no overlap, tap >= 24px, forbid /foo/`)
  const parts = splitTopLevel(s, ',');
  for (let i = 0; i < parts.length; i++) {
    const part = parts[i];
    const low = part.toLowerCase();
    if (/^forbid\b/i.test(part) && i > 0) {
      // `forbid` takes a comma-separated list, so it owns the rest of the line.
      applyInvariantLine(targetObj, parts.slice(i).join(', '), lineNum, sourceLine);
      return;
    }
    if (LAYOUT_RULE_MAP[low]) {
      targetObj.layoutRules = targetObj.layoutRules || [];
      if (!targetObj.layoutRules.includes(LAYOUT_RULE_MAP[low])) {
        targetObj.layoutRules.push(LAYOUT_RULE_MAP[low]);
      }
    } else if (parts.length > 1 && /^(?:tap\s*>=|min-tap|layout\s*:)/i.test(part)) {
      applyInvariantLine(targetObj, part, lineNum, sourceLine);
    } else {
      throw new StateflowSyntaxError(`Unrecognized invariant clause "${part}"`, lineNum, 1, sourceLine);
    }
  }
}

export function validateStateGraph(ir) {
  const errors = [];
  const warnings = [];
  const stateNames = new Set(Object.keys(ir.states));

  if (stateNames.size === 0) {
    errors.push('Spec defines no states');
    return { valid: false, errors, warnings };
  }

  const setups = ir.setups || {};
  const checkStep = (owner, step) => {
    if (step.kind === 'use' && !Object.hasOwn(setups, step.setup)) {
      errors.push(`${owner} references undefined setup "${step.setup}"`);
    }
    if (step.kind !== 'action') return;
    const verbs = step.verbs || [];
    for (const v of verbs) {
      if (!KNOWN_VERBS.has(v)) errors.push(`${owner} uses unknown verb or undefined alias "${v}"`);
    }
    const uncombinable = verbs.length > 1 && verbs.find((v) => UNCOMBINABLE_VERBS.has(v));
    if (uncombinable) errors.push(`${owner} combines "${verbs.join('|')}", but "${uncombinable}" must be separate (put spaces around the |)`);
    const needsTarget = verbs.find((v) => TARGET_REQUIRED_VERBS.has(v));
    if (needsTarget && !step.target) errors.push(`${owner} uses "${needsTarget}" without a target`);
    const takesValue = verbs.includes('fill') || verbs.includes('select');
    if (takesValue && step.value === undefined) {
      errors.push(`${owner} uses "${verbs.join('|')}" without a value (expected: ${verbs[0]} "Field" = "value")`);
    } else if (!takesValue && step.value !== undefined && verbs.every((v) => KNOWN_VERBS.has(v))) {
      errors.push(`${owner} gives a value to "${verbs.join('|')}", which does not accept one`);
    }
  };

  // Validate entry steps, setups (including `use` cycles) & transition endpoints
  for (const [name, st] of Object.entries(ir.states)) {
    for (const step of st.entry || []) checkStep(`State "${name}"`, step);
  }
  const reachesSetup = (from, goal, seen = new Set()) =>
    (setups[from] || []).some((step) => {
      if (step.kind !== 'use') return false;
      if (step.setup === goal) return true;
      if (seen.has(step.setup)) return false;
      seen.add(step.setup);
      return reachesSetup(step.setup, goal, seen);
    });
  for (const [name, steps] of Object.entries(setups)) {
    for (const step of steps) checkStep(`Setup "${name}"`, step);
    if (reachesSetup(name, name)) errors.push(`Setup "${name}" uses itself recursively`);
  }

  const adj = new Map([...stateNames].map((s) => [s, []]));
  for (const tr of ir.transitions) {
    if (!stateNames.has(tr.from)) errors.push(`Transition "${tr.id}" has unknown source state "${tr.from}"`);
    if (!stateNames.has(tr.to)) errors.push(`Transition "${tr.id}" targets undefined state "${tr.to}"`);
    else adj.get(tr.from)?.push(tr.to);

    for (const step of tr.steps) checkStep(`Transition "${tr.id}"`, step);
  }

  // Validate flows
  for (const flow of ir.flows || []) {
    if (flow.states.length === 0) errors.push(`Flow "${flow.name}" lists no states`);
    else if (stateNames.has(flow.states[0]) && !(ir.entryStates || []).includes(flow.states[0])) {
      errors.push(`Flow "${flow.name}" starts at "${flow.states[0]}", which is not an entry state: give it (open "/path") or start earlier`);
    }
    for (const st of flow.states) {
      if (!stateNames.has(st)) {
        errors.push(`Flow "${flow.name}" references undefined state "${st}"`);
      }
    }
    for (let i = 0; i < flow.states.length - 1; i++) {
      const from = flow.states[i];
      const to = flow.states[i + 1];
      if (stateNames.has(from) && stateNames.has(to)) {
        const hasEdge = ir.transitions.some((tr) => tr.from === from && tr.to === to);
        if (!hasEdge) {
          errors.push(`Flow "${flow.name}" has no direct transition from "${from}" to "${to}"`);
        }
      }
    }
  }

  // Reachability warnings from entry states
  const entryStates = ir.entryStates || [];
  const visited = new Set(entryStates);
  const queue = [...entryStates];
  while (queue.length > 0) {
    const cur = queue.shift();
    for (const next of adj.get(cur) || []) {
      if (!visited.has(next)) {
        visited.add(next);
        queue.push(next);
      }
    }
  }
  for (const s of stateNames) {
    if (!visited.has(s)) {
      warnings.push(`State "${s}" is unreachable from entry state(s): ${entryStates.join(', ')}`);
    }
  }

  return { valid: errors.length === 0, errors, warnings };
}

export function parseStateflow(source, options = {}) {
  const expandVerbCombos = Boolean(options.expandVerbCombos);
  const visitedFiles = options._visitedFiles || new Set();
  const resolveImport =
    options.resolveImport ||
    ((importPath) => {
      if (!options.baseDir) {
        throw new Error(`Cannot resolve import "${importPath}" without baseDir or resolveImport option`);
      }
      const full = path.resolve(options.baseDir, importPath);
      if (visitedFiles.has(full)) return null;
      visitedFiles.add(full);
      return { source: fs.readFileSync(full, 'utf8'), baseDir: path.dirname(full) };
    });

  const lines = String(source || '').split(/\r?\n/);
  const ir = {
    irVersion: 1,
    app: 'Untitled',
    ...(options.sourceFile ? { sourceFile: options.sourceFile } : {}),
    baseUrl: null,
    viewports: [1280, 390],
    always: {
      layoutRules: [...ALL_LAYOUT_RULES],
      minTargetPx: null,
      forbiddenText: [],
    },
    aliases: {},
    setups: {},
    entryStates: [],
    states: {},
    transitions: [],
    flows: [],
  };

  let explicitAlwaysLayout = false;
  const importWarnings = [];
  const applyAlways = (text, lineNum, original) => {
    if (!explicitAlwaysLayout && namesLayoutRules(text)) {
      ir.always.layoutRules = [];
      explicitAlwaysLayout = true;
      explicitLayoutIrs.add(ir);
    }
    applyInvariantLine(ir.always, text, lineNum, original);
  };
  const aliasMap = new Map();
  const declared = new Set();
  /** The later of two would silently win. Overriding an imported one is fine. */
  const declareOnce = (kind, name, lineNum, original) => {
    const key = `${kind} ${name}`;
    if (declared.has(key)) throw new StateflowSyntaxError(`Duplicate ${kind} declaration "${name}"`, lineNum, 1, original);
    declared.add(key);
  };
  let currentBlock = null; // { kind: 'always'|'setup'|'state'|'flow', name?, indent }
  const rawTransitions = [];

  for (let idx = 0; idx < lines.length; idx++) {
    const lineNum = idx + 1;
    const original = lines[idx];
    const noComment = stripComment(original);
    if (!noComment.trim()) continue;

    const indent = noComment.match(/^(\s*)/)[1].length;
    const trimmed = noComment.trim();

    if (currentBlock && indent <= currentBlock.indent) {
      currentBlock = null;
    }

    if (currentBlock) {
      if (currentBlock.kind === 'always') {
        applyAlways(trimmed, lineNum, original);
        continue;
      }

      if (currentBlock.kind === 'setup') {
        ir.setups[currentBlock.name].push(parseSingleActionStep(trimmed, lineNum, original));
        continue;
      }

      if (currentBlock.kind === 'flow') {
        const flow = ir.flows[ir.flows.length - 1];
        const chain = splitTopLevel(trimmed, '->').map((s) => s.trim()).filter(Boolean);
        flow.states.push(...chain);
        continue;
      }

      if (currentBlock.kind === 'state') {
        const st = ir.states[currentBlock.name];

        // Transition: `-> trigger => TargetState`
        if (trimmed.startsWith('->')) {
          const rest = trimmed.slice(2).trim();
          const arrowParts = splitTopLevel(rest, '=>');
          if (arrowParts.length !== 2 || !arrowParts[0] || !arrowParts[1]) {
            throw new StateflowSyntaxError('Expected transition syntax: -> <trigger> => <TargetState>', lineNum, 1, original);
          }
          const targetState = arrowParts[1].trim();
          if (!/^[A-Za-z_][A-Za-z0-9_-]*$/.test(targetState)) {
            throw new StateflowSyntaxError(`Invalid target state name "${targetState}"`, lineNum, 1, original);
          }
          rawTransitions.push({
            from: currentBlock.name,
            to: targetState,
            rawTrigger: arrowParts[0],
            branches: parseTriggerBranches(arrowParts[0], lineNum, original),
            lineNum,
          });
          continue;
        }

        // `entry: ...`
        const entryM = /^entry\s*:\s*([\s\S]+)$/.exec(trimmed);
        if (entryM) {
          const steps = splitTopLevel(entryM[1], /\s+then\s+/i).map((p) => parseSingleActionStep(p, lineNum, original));
          st.entry.push(...steps);
          if (!ir.entryStates.includes(currentBlock.name)) ir.entryStates.push(currentBlock.name);
          continue;
        }

        // `see ...` or `not see ...`
        const seeM = /^(not\s+)?see\s+([\s\S]+)$/.exec(trimmed);
        if (seeM) {
          const negated = Boolean(seeM[1]);
          const targets = splitTopLevel(seeM[2], ',').map((t) => parseTarget(t, lineNum, original, { requireQuoted: true }));
          for (const target of targets) {
            st.assertions.push({ kind: 'see', negated, target });
            st.assertionLines.push(lineNum);
          }
          continue;
        }

        // `keep: alignment, gaps`
        const keepM = /^keep\s*:\s*([\s\S]+)$/.exec(trimmed);
        if (keepM) {
          const rules = new Set(st.diffRules);
          for (const tok of splitTopLevel(keepM[1], ',')) {
            const low = tok.toLowerCase();
            if (low === 'all') {
              for (const r of ALL_DIFF_RULES) rules.add(r);
            } else if (DIFF_RULE_MAP[low]) {
              rules.add(DIFF_RULE_MAP[low]);
            } else {
              throw new StateflowSyntaxError(`Unknown keep rule "${tok}"`, lineNum, 1, original);
            }
          }
          st.diffRules = [...rules];
          continue;
        }

        // `capture screenshot ["label"]`
        const capM = /^capture\s+screenshot(?:\s+([\s\S]+))?$/.exec(trimmed);
        if (capM) {
          st.captureScreenshot = true;
          if (capM[1]) st.screenshotLabel = unquote(capM[1], lineNum, original);
          continue;
        }

        // Per-state invariant override (`layout:`, `tap >=`, `forbid`)
        st.invariants = st.invariants || {};
        applyInvariantLine(st.invariants, trimmed, lineNum, original);
        continue;
      }
    }

    // Top-level declarations
    const appM = /^app\s+([A-Za-z_][A-Za-z0-9_ -]*?)(?:\s*@\s*([\d,\s]+))?$/.exec(trimmed);
    if (appM) {
      ir.app = appM[1].trim();
      if (appM[2]) {
        const vps = appM[2]
          .split(',')
          .map((n) => Number(n.trim()))
          .filter((n) => Number.isFinite(n) && n > 0);
        if (vps.length === 0) {
          throw new StateflowSyntaxError('Viewport list after @ must contain positive numbers', lineNum, 1, original);
        }
        ir.viewports = vps;
      }
      continue;
    }

    const baseM = /^base\s+([\s\S]+)$/.exec(trimmed);
    if (baseM) {
      ir.baseUrl = unquote(baseM[1], lineNum, original);
      continue;
    }

    const importM = /^import\s+([\s\S]+)$/.exec(trimmed);
    if (importM) {
      const impPath = unquote(importM[1], lineNum, original);
      const loaded = resolveImport(impPath);
      if (loaded) {
        const subIr = parseStateflow(loaded.source, {
          ...options,
          baseDir: loaded.baseDir,
          _visitedFiles: visitedFiles,
          _skipValidation: true,
        });
        for (const [k, v] of Object.entries(subIr.aliases)) {
          if (!aliasMap.has(k)) {
            aliasMap.set(k, v);
            ir.aliases[k] = v;
          }
        }
        for (const [k, v] of Object.entries(subIr.setups)) {
          if (!Object.hasOwn(ir.setups, k)) ir.setups[k] = v;
        }
        if (subIr.always.minTargetPx !== null && ir.always.minTargetPx === null) {
          ir.always.minTargetPx = subIr.always.minTargetPx;
        }
        if (explicitLayoutIrs.has(subIr) && !explicitAlwaysLayout) {
          ir.always.layoutRules = [...subIr.always.layoutRules];
          explicitLayoutIrs.add(ir);
        }
        const ignoredStates = Object.keys(subIr.states);
        if (ignoredStates.length > 0) {
          importWarnings.push(`Import "${impPath}" declares state(s) that are not merged: ${ignoredStates.join(', ')}`);
        }
        for (const f of subIr.always.forbiddenText) {
          ir.always.forbiddenText.push(f);
        }
      }
      continue;
    }

    const alwaysBlockM = /^always\s*:\s*([\s\S]*)$/.exec(trimmed);
    if (alwaysBlockM) {
      if (alwaysBlockM[1]) {
        applyAlways(alwaysBlockM[1], lineNum, original);
      } else {
        currentBlock = { kind: 'always', indent };
      }
      continue;
    }

    const aliasM = /^alias\s+([A-Za-z_][A-Za-z0-9_-]*)\s*=\s*([\s\S]+)$/.exec(trimmed);
    if (aliasM) {
      const name = aliasM[1];
      declareOnce('alias', name, lineNum, original);
      const def = { raw: aliasM[2].trim(), branches: parseTriggerBranches(aliasM[2], lineNum, original) };
      aliasMap.set(name, def);
      ir.aliases[name] = def;
      continue;
    }

    const setupM = /^setup\s+([A-Za-z_][A-Za-z0-9_-]*)\s*:$/.exec(trimmed);
    if (setupM) {
      const name = setupM[1];
      declareOnce('setup', name, lineNum, original);
      ir.setups[name] = [];
      currentBlock = { kind: 'setup', name, indent };
      continue;
    }

    const stateM = /^state\s+([A-Za-z_][A-Za-z0-9_-]*)(?:\s*\(([\s\S]+)\))?\s*:$/.exec(trimmed);
    if (stateM) {
      const name = stateM[1];
      declareOnce('state', name, lineNum, original);
      const entrySteps = stateM[2]
        ? splitTopLevel(stateM[2], /\s+then\s+/i).map((p) => parseSingleActionStep(p, lineNum, original))
        : [];
      ir.states[name] = {
        name,
        line: lineNum,
        entry: entrySteps,
        assertions: [],
        assertionLines: [],
        diffRules: [],
        captureScreenshot: false,
      };
      if (entrySteps.length > 0) ir.entryStates.push(name);
      currentBlock = { kind: 'state', name, indent };
      continue;
    }

    const flowM = /^flow\s+([A-Za-z_][A-Za-z0-9_-]*)\s*:$/.exec(trimmed);
    if (flowM) {
      declareOnce('flow', flowM[1], lineNum, original);
      ir.flows.push({ name: flowM[1], states: [] });
      currentBlock = { kind: 'flow', name: flowM[1], indent };
      continue;
    }

    throw new StateflowSyntaxError(`Unexpected statement "${trimmed}"`, lineNum, 1, original);
  }

  // Default entry state to first declared state if none had explicit entry:
  const stateKeys = Object.keys(ir.states);
  if (ir.entryStates.length === 0 && stateKeys.length > 0) {
    ir.entryStates.push(stateKeys[0]);
  }

  for (const st of Object.values(ir.states)) st.entry = expandSequenceWithAliases(st.entry, aliasMap);
  for (const name of Object.keys(ir.setups)) ir.setups[name] = expandSequenceWithAliases(ir.setups[name], aliasMap);

  // Expand transitions (disjunction branches + aliases + optional verb-combo expansion)
  const edgeCounters = new Map();
  for (const rt of rawTransitions) {
    const groupKey = `${rt.from}->${rt.to}`;
    for (const branch of rt.branches) {
      const expandedChains = expandBranchWithAliases(branch, aliasMap);
      for (const chain of expandedChains) {
        // Optional expansion of inline `click|tap` into separate single-verb edges
        let finalChains = [chain];
        if (expandVerbCombos) {
          finalChains = [[]];
          for (const step of chain) {
            if (step.kind === 'action' && Array.isArray(step.verbs) && step.verbs.length > 1) {
              const next = [];
              for (const prefix of finalChains) {
                for (const v of step.verbs) {
                  next.push([...prefix, { ...step, verbs: [v] }]);
                }
              }
              finalChains = next;
            } else {
              for (const prefix of finalChains) prefix.push(step);
            }
          }
        }

        for (const steps of finalChains) {
          const seq = edgeCounters.get(groupKey) || 0;
          edgeCounters.set(groupKey, seq + 1);
          const variant = steps.map(formatStepLabel).join(' then ');
          ir.transitions.push({
            id: `${groupKey}#${seq}`,
            from: rt.from,
            to: rt.to,
            variant,
            multiInput: steps.some((st) => st.kind === 'action' && (st.verbs?.length || 0) > 1),
            steps,
            line: rt.lineNum,
          });
        }
      }
    }
  }

  if (!options._skipValidation) {
    ir.validation = validateStateGraph(ir);
    ir.validation.warnings.push(...importWarnings);
  }
  return ir;
}

export function parseStateflowFile(filePath, options = {}) {
  const full = path.resolve(filePath);
  const source = fs.readFileSync(full, 'utf8');
  return parseStateflow(source, {
    ...options,
    sourceFile: options.sourceFile || filePath,
    baseDir: path.dirname(full),
    _visitedFiles: new Set([full]),
  });
}
