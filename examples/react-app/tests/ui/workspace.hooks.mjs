// Companion JS hooks invoked from tests/ui/workspace.ui via `do seedWorkspace(...)`.
// Keeps auth, API seeding, and localStorage setup out of the declarative .ui spec.

export const seedLog = [];

export async function seedWorkspace(args = {}, ctx = {}) {
  const payload = {
    planName: args.plan || 'Starter Plan',
    members: [
      { name: 'Elena Novak', email: 'elena@acme.dev', role: 'Admin' },
      { name: 'Marcus Chen', email: 'marcus@acme.dev', role: 'Editor' },
      { name: 'Priya Patel', email: 'priya@acme.dev', role: 'Viewer' },
    ],
  };
  seedLog.push({ run: ctx.run || 'unknown', plan: payload.planName });
  // In a real app, call your test seed HTTP endpoint here (e.g. `await fetch(seedUrl, { method: 'POST', ... })`)
  // or inject via a Playwright page helper if using a custom driver wrapper.
  ctx.seedPayload = payload;
}

export default { seedWorkspace };
