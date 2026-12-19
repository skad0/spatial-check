// Companion hooks example for Stateflow `.ui` specs (`--hooks examples/specs/checkout.hooks.mjs`).
// Keeps .ui files 100% platform-agnostic while supporting test-data seeding or auth injection.

export async function seedCart({ items = 1 } = {}, ctx) {
  // Replace with your app's seed API / DB helper / localStorage bootstrap.
  ctx.seededItems = items;
}

export async function clearSession(_args, ctx) {
  ctx.sessionCleared = true;
}
