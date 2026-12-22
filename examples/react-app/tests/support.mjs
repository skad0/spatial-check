// Serves the production build and shares one browser per test file.

import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { after, before } from 'node:test';
import { fileURLToPath } from 'node:url';
import { launchChromium } from '@spatial-check/core/playwright';

const appRoot = fileURLToPath(new URL('..', import.meta.url));
const distDir = path.join(appRoot, 'dist');
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css' };

export const specPath = (name) => path.join(appRoot, 'tests/ui', `${name}.ui`);
export const resultsPath = (...parts) => path.join(appRoot, 'test-results', ...parts);

/** Starts everything before the file's tests. Read `app.url` and `app.browser` inside a test. */
export function useApp() {
  const app = {};
  let server;
  before(async () => {
    if (!fs.existsSync(path.join(distDir, 'index.html'))) throw new Error('Run `npm run build` first');
    server = http.createServer((req, res) => {
      const file = path.join(distDir, path.normalize(new URL(req.url, 'http://localhost').pathname));
      const isAsset = path.extname(file) && fs.existsSync(file);
      const served = isAsset ? file : path.join(distDir, 'index.html'); // client-side routes
      res.writeHead(200, { 'Content-Type': TYPES[path.extname(served)] || 'application/octet-stream' });
      fs.createReadStream(served).pipe(res);
    });
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    app.url = `http://127.0.0.1:${server.address().port}`;
    app.browser = await launchChromium();
  });
  after(async () => {
    await app.browser?.close();
    server?.close();
  });
  return app;
}
