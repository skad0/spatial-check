#!/usr/bin/env node
// Audits well-known public pages, which are mostly laid out as intended, so findings there are mostly
// false alarms. Run it before and after changing a rule and review the difference. Sites change, so
// this is not part of the test suite.
//
// Usage:
//   node scripts/benchmark.mjs --save benchmark-before.json      # audit and save
//   node scripts/benchmark.mjs --compare benchmark-before.json   # audit and list what is new or gone
//   node scripts/benchmark.mjs --only react.dev --verbose        # every finding of matching sites
//   node scripts/benchmark.mjs https://example.com             # other pages

import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import { parseArgs } from 'node:util';
import { auditPage, launchChromium } from '../packages/spatial-check/src/playwright.mjs';

const SITES = [
  'https://en.wikipedia.org/wiki/Page_layout',
  'https://developer.mozilla.org/en-US/docs/Web/CSS/Guides/Grid_layout',
  'https://github.com/microsoft/playwright',
  'https://news.ycombinator.com/',
  'https://www.gov.uk/',
  'https://docs.python.org/3/',
  'https://react.dev/',
  'https://tailwindcss.com/',
  'https://stripe.com/',
  'https://www.rust-lang.org/',
  'https://www.smashingmagazine.com/',
  'https://www.nasa.gov/',
  // Clip the whole page with a wrapper.
  'https://webflow.com/',
  'https://linear.app/',
];
const VIEWPORTS = [1280, 390];
const PARALLEL = 4;
const LOAD_TIMEOUT_MS = 20_000;
const LATE_CONTENT_MS = 1500;

const { values: flags, positionals } = parseArgs({
  allowPositionals: true,
  options: { save: { type: 'string' }, compare: { type: 'string' }, only: { type: 'string' }, verbose: { type: 'boolean' } },
});

const describe = (f) => `${f.viewportId} ${f.kind}${f.severity === 'warning' ? ' (warning)' : ''}: ${f.message}`;
/** Ignores sizes in the message, which move with the content of the page. */
const keyOf = (f) => [f.viewportId, f.kind, f.nodeId, f.secondaryNodeId ?? ''].join('\0');

async function auditSite(browser, url) {
  const page = await browser.newPage({ viewport: { width: VIEWPORTS[0], height: 900 } });
  try {
    const response = await page.goto(url, { waitUntil: 'load', timeout: LOAD_TIMEOUT_MS });
    if (!response?.ok()) return { url, error: `HTTP ${response?.status()}` };
    await page.waitForTimeout(LATE_CONTENT_MS);
    const { findings, durationMs } = await auditPage(page, { viewports: VIEWPORTS });
    return { url, durationMs, findings };
  } catch (err) {
    return { url, error: String(err.message).split('\n')[0] };
  } finally {
    await page.close();
  }
}

async function auditAll(urls) {
  const browser = await launchChromium();
  const results = new Array(urls.length);
  let next = 0;
  const work = async () => {
    while (next < urls.length) {
      const index = next++;
      results[index] = await auditSite(browser, urls[index]);
    }
  };
  await Promise.all(Array.from({ length: PARALLEL }, work));
  await browser.close();
  return results;
}

function printCounts(sites) {
  const kinds = [...new Set(sites.flatMap((s) => (s.findings || []).map((f) => f.kind)))].sort();
  const count = (list, kind) => list.filter((f) => f.kind === kind).length;
  const all = sites.flatMap((s) => s.findings || []);
  const rows = sites.map((s) => ({
    site: s.url.replace(/^https:\/\/(www\.)?/, '').slice(0, 32),
    ...(s.error ? { error: s.error.slice(0, 60) } : Object.fromEntries(kinds.map((k) => [k, count(s.findings, k)]))),
    ...(s.error ? {} : { total: s.findings.length, ms: Math.round(s.durationMs) }),
  }));
  console.table([...rows, { site: 'all', ...Object.fromEntries(kinds.map((k) => [k, count(all, k)])), total: all.length }]);
}

function printChanges(before, after) {
  for (const site of after) {
    const previous = before.find((s) => s.url === site.url);
    if (!previous?.findings || !site.findings) {
      console.log(`\n${site.url}: not compared (${site.error || previous?.error || 'not in the earlier run'})`);
      continue;
    }
    const missingFrom = (list, other) => {
      const known = new Set(other.map(keyOf));
      return list.filter((f) => !known.has(keyOf(f)));
    };
    const added = missingFrom(site.findings, previous.findings);
    const removed = missingFrom(previous.findings, site.findings);
    console.log(`\n${site.url}: ${added.length} new, ${removed.length} gone`);
    for (const f of added) console.log(`  + ${describe(f)}`);
    for (const f of removed) console.log(`  - ${describe(f)}`);
  }
}

const urls = positionals.length > 0 ? positionals : SITES.filter((url) => !flags.only || url.includes(flags.only));
const earlier = flags.compare ? JSON.parse(fs.readFileSync(flags.compare, 'utf8')) : null;
const sites = await auditAll(urls);
printCounts(sites);
if (flags.verbose) for (const s of sites) for (const f of s.findings || []) console.log(`${s.url} ${describe(f)}`);
if (earlier) printChanges(earlier.sites, sites);
if (flags.save) {
  const commit = execFileSync('git', ['describe', '--always', '--dirty'], { encoding: 'utf8' }).trim();
  fs.writeFileSync(flags.save, `${JSON.stringify({ commit, date: new Date().toISOString(), sites }, null, 2)}\n`);
  console.log(`Saved to ${flags.save}`);
}
if (sites.every((s) => s.error)) process.exitCode = 1;
