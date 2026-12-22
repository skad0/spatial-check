// Strict CLI flag checks shared by `spatial-check` and `stateflow`.
// A CI gate must not turn green because a flag was misspelled, so anything unrecognized is an error.

const CHECKS = {
  bool: (v) => (v === true ? null : 'does not take a value'),
  text: (v) => (typeof v === 'string' && v.trim() ? null : 'requires a value'),
  file: (v) => (typeof v === 'string' && v.trim() ? null : 'requires a file path'),
  list: (v) => (Array.isArray(v) && v.every((x) => x.trim()) ? null : 'requires a value'),
  number: (v) => (typeof v === 'string' && v.trim() && Number(v) > 0 ? null : 'requires a positive number'),
  integer: (v) => (typeof v === 'string' && /^\d+$/.test(v) ? null : 'requires a whole number'),
  attributes: (v) =>
    typeof v === 'string' && v.split(',').every((a) => /^[a-z_:][\w:.-]*$/i.test(a.trim()))
      ? null
      : 'requires comma-separated attribute names, e.g. id,data-testid',
  widths: (v) =>
    typeof v === 'string' && v.split(',').every((w) => w.trim() && Number(w) > 0)
      ? null
      : 'requires comma-separated positive widths, e.g. 1280,390',
};

function checkOneOf(value, allowed, isList) {
  if (typeof value !== 'string' || !value.trim()) return `requires a value (${allowed.join(', ')})`;
  const items = isList ? value.split(',').map((s) => s.trim()).filter(Boolean) : [value];
  const unknown = items.filter((item) => !allowed.includes(item));
  return unknown.length > 0 ? `does not recognize ${unknown.join(', ')} (expected: ${allowed.join(', ')})` : null;
}

/** `--id-attributes id,data-testid` as an option, or nothing when the flag is absent. */
export function idAttributesOption(flags) {
  return flags['id-attributes'] ? { idAttributes: flags['id-attributes'].split(',').map((a) => a.trim()) } : {};
}

/**
 * Validate parsed flags against a command's spec: `{ [flag]: checkName | { oneOf } | { listOf } }`.
 * Returns an error message, or null when every flag is known and well formed.
 */
export function findFlagError(command, flags, spec) {
  for (const [name, value] of Object.entries(flags)) {
    const rule = spec[name];
    if (!rule) {
      const known = Object.keys(spec).map((f) => `--${f}`);
      return `unknown flag --${name} for "${command}"${known.length > 0 ? ` (expected: ${known.join(', ')})` : ''}`;
    }
    const problem =
      typeof rule === 'string' ? CHECKS[rule](value) : checkOneOf(value, rule.oneOf || rule.listOf, Boolean(rule.listOf));
    if (problem) return `--${name} ${problem}`;
  }
  return null;
}
