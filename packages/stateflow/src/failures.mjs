// Step failures that are not geometry findings, in the shape every reporter consumes:
// `{ kind, message, line?, assertion? }`.

export function stepFailures(step) {
  return [...(step?.actionError ? [step.actionError] : []), ...(step?.semantics?.failures || [])];
}

const ANSI_RE = /\u001b\[[0-9;]*m/g;

export function describeError(err) {
  const text = err instanceof Error ? err.message : String(err);
  return text.replace(ANSI_RE, '').split('\n')[0].trim();
}
