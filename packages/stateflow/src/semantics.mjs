// Platform-agnostic semantic / accessibility assertion evaluator (`see` / `not see`).

export function norm(s) {
  return String(s ?? '').replace(/\s+/g, ' ').trim().toLowerCase();
}

function nodeMatchesText(node, expectedText) {
  const needle = norm(expectedText);
  if (!needle) return false;
  return (
    norm(node.text).includes(needle) ||
    norm(node.label).includes(needle) ||
    norm(node.name).includes(needle)
  );
}

function nodeMatchesRole(node, expectedRole) {
  const role = norm(node.role);
  const want = norm(expectedRole);
  if (role === want) return true;
  // `textbox` / `input` are what authors call any typed field, whatever its exact ARIA role.
  if (want === 'textbox' && (role === 'searchbox' || role === 'spinbutton')) return true;
  if (want === 'input' && ['textbox', 'searchbox', 'spinbutton', 'combobox'].includes(role)) return true;
  if (want === 'text' && !role) return true;
  if (want === 'checkbox' && role === 'switch') return true;
  if (want === 'dialog' && (role === 'alertdialog' || role === 'dialog')) return true;
  return false;
}

function describeTarget(target) {
  if (!target) return '(empty)';
  if (target.role && Array.isArray(target.items)) {
    return `${target.role} [${target.items.map((i) => JSON.stringify(i)).join(', ')}]`;
  }
  if (target.role && target.name) return `${target.role} ${JSON.stringify(target.name)}`;
  if (target.text) return JSON.stringify(target.text);
  return String(target.raw || JSON.stringify(target));
}

/** Nodes inside `container`, or null when the driver does not report parent links. */
function descendantsOf(container, nodes) {
  if (container.id === undefined || !nodes.some((n) => n.parentId !== undefined)) return null;
  const byId = new Map(nodes.map((n) => [n.id, n]));
  return nodes.filter((n) => {
    for (let cur = byId.get(n.parentId), guard = 0; cur && guard < 256; cur = byId.get(cur.parentId), guard++) {
      if (cur === container) return true;
    }
    return false;
  });
}

function targetIsVisible(target, visibleNodes) {
  if (!target) return { matched: false, detail: 'empty target' };

  // Container role + required child items (e.g. `menu ["Edit", "Delete"]`)
  if (target.role && Array.isArray(target.items)) {
    const containers = visibleNodes.filter((n) => nodeMatchesRole(n, target.role));
    if (containers.length === 0) {
      return { matched: false, detail: `no visible ${target.role} container found` };
    }
    // One container must hold every item; report the closest candidate otherwise.
    let missing = target.items;
    for (const container of containers) {
      const scope = [container, ...(descendantsOf(container, visibleNodes) || visibleNodes)];
      const absent = target.items.filter((item) => !scope.some((n) => nodeMatchesText(n, item)));
      if (absent.length === 0) return { matched: true };
      if (absent.length < missing.length) missing = absent;
    }
    return { matched: false, detail: `${target.role} missing visible item(s): ${missing.join(', ')}` };
  }

  // Role + accessible name (e.g. `button "Pay now"`)
  if (target.role && target.name) {
    const found = visibleNodes.some((n) => nodeMatchesRole(n, target.role) && nodeMatchesText(n, target.name));
    return found
      ? { matched: true }
      : { matched: false, detail: `expected visible ${target.role} "${target.name}"` };
  }

  // Plain visible text (e.g. `"Order summary"`)
  if (target.text) {
    const found = visibleNodes.some((n) => nodeMatchesText(n, target.text));
    return found
      ? { matched: true }
      : { matched: false, detail: `expected visible text "${target.text}"` };
  }

  return { matched: false, detail: `unsupported target ${describeTarget(target)}` };
}

/** Best semantic node for an action target: exact text first, then text that contains it, then an exact id. */
export function findSemanticTarget(semanticNodes, target) {
  const wanted = target?.name || target?.text || target?.raw;
  const needle = norm(wanted);
  if (!needle) return null;
  const candidates = semanticNodes.filter((n) => n.visible !== false && (!target.role || nodeMatchesRole(n, target.role)));
  const texts = (n) => [norm(n.name), norm(n.text)];
  return (
    candidates.find((n) => texts(n).includes(needle)) ||
    candidates.find((n) => texts(n).some((t) => t.includes(needle))) ||
    candidates.find((n) => n.id === wanted) ||
    null
  );
}

const TARGET_POLL_MS = 150;

/** Look for an action's target until it appears. `look` returns semantic nodes and may fail meanwhile. */
export async function waitForSemanticTarget(look, target, timeoutMs) {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    let problem = '';
    try {
      const node = findSemanticTarget(await look(), target);
      if (node) return node;
    } catch (err) {
      problem = ` (${err.message})`;
    }
    if (Date.now() >= deadline) throw new Error(`timeout waiting for ${describeTarget(target)}${problem}`);
    await new Promise((resolve) => setTimeout(resolve, TARGET_POLL_MS));
  }
}

/**
 * A point for `click outside`: in no dialog or menu and, if possible, on no control either. Keeps away
 * from the corners, where phones have a status bar and desktops a window title or system menu.
 */
export function pointOutside({ nodes, viewportWidthPx: width, viewportHeightPx: height }) {
  const points = [[0.5, 0.1], [0.03, 0.5], [0.97, 0.5], [0.5, 0.93], [0.03, 0.12], [0.97, 0.12], [0.03, 0.9], [0.97, 0.9]].map(([x, y]) => ({ x: x * width, y: y * height }));
  const isIn = ({ x, y }) => ({ rect }) => x >= rect.x && x <= rect.x + rect.w && y >= rect.y && y <= rect.y + rect.h;
  const popovers = nodes.filter((n) => n.isPopover);
  const controls = nodes.filter((n) => n.isInteractive);
  const outside = points.filter((p) => !popovers.some(isIn(p)));
  const best = outside.find((p) => !controls.some(isIn(p))) || outside[0];
  if (!best) throw new Error('nothing is outside the open dialog or menu');
  return { x: Math.round(best.x), y: Math.round(best.y) };
}

export function evaluateSemanticAssertions(assertions = [], semanticNodes = []) {
  const visible = (semanticNodes || []).filter((n) => n && n.visible !== false);
  const failures = [];

  for (const assertion of assertions || []) {
    if (assertion.kind !== 'see') continue;
    const res = targetIsVisible(assertion.target, visible);
    if (!assertion.negated && !res.matched) {
      failures.push({
        kind: 'SEMANTIC_MISSING',
        assertion,
        message: `see ${describeTarget(assertion.target)} failed: ${res.detail}`,
      });
    } else if (assertion.negated && res.matched) {
      failures.push({
        kind: 'SEMANTIC_FORBIDDEN_VISIBLE',
        assertion,
        message: `not see ${describeTarget(assertion.target)} failed: element is visible`,
      });
    }
  }

  return {
    ok: failures.length === 0,
    checkedCount: (assertions || []).length,
    failures,
  };
}
