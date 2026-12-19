// Platform-agnostic semantic / accessibility assertion evaluator (`see` / `not see`).

function norm(s) {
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
  if (want === 'input' && (role === 'textbox' || role === 'searchbox' || role === 'combobox')) return true;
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

function targetIsVisible(target, visibleNodes) {
  if (!target) return { matched: false, detail: 'empty target' };

  // Container role + required child items (e.g. `menu ["Edit", "Delete"]`)
  if (target.role && Array.isArray(target.items)) {
    const containers = visibleNodes.filter((n) => nodeMatchesRole(n, target.role));
    if (containers.length === 0) {
      return { matched: false, detail: `no visible ${target.role} container found` };
    }
    const missing = [];
    for (const item of target.items) {
      const found = visibleNodes.some((n) => nodeMatchesText(n, item));
      if (!found) missing.push(item);
    }
    if (missing.length > 0) {
      return { matched: false, detail: `${target.role} missing visible item(s): ${missing.join(', ')}` };
    }
    return { matched: true };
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
