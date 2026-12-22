// Hooks called from the .ui specs with `do seedWorkspace(...)`.
//
// The runner opens the app before running hooks, so the page has the right origin and storage is
// writable. The spec's own `open` then loads the page again, and the app starts with this data.

/** @param args {{ plan?: string, invoices?: 'ok' | 'empty' | 'error' }} */
export async function seedWorkspace({ plan = 'Starter Plan', invoices = 'ok' }, { driver }) {
  await driver.page.evaluate(
    (seed) => localStorage.setItem('pulseboard_seed', JSON.stringify(seed)),
    { planName: plan, invoices },
  );
}

export default { seedWorkspace };
