// Documentation that can be checked is checked: links, flags, rules, imports and spec examples.

import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import { AUDIT_KINDS, DEFAULT_AUDIT_OPTIONS } from '../packages/spatial-check/src/audit.mjs';
import { COMMAND_FLAGS as CORE_FLAGS } from '../packages/spatial-check/src/cli.mjs';
import { DEFAULT_DIFF_OPTIONS, DIFF_KINDS } from '../packages/spatial-check/src/diff.mjs';
import { MCP_TOOLS } from '../packages/spatial-check/src/mcp.mjs';
import { COMMAND_FLAGS as STATEFLOW_FLAGS } from '../packages/stateflow/src/cli.mjs';
import { STATEFLOW_MCP_TOOLS, parseStateflow } from '../packages/stateflow/src/index.mjs';

const root = fileURLToPath(new URL('..', import.meta.url));
const read = (file) => fs.readFileSync(path.join(root, file), 'utf8');
const files = execFileSync('git', ['ls-files', '--cached', '--others', '--exclude-standard', '*.md'], { cwd: root, encoding: 'utf8' })
  .trim()
  .split('\n')
  .filter((file) => fs.existsSync(path.join(root, file)));
const codeBlocks = (text, lang) => [...text.matchAll(new RegExp(`^ *\`\`\`${lang}\\n([\\s\\S]*?)^ *\`\`\``, 'gm'))].map((m) => m[1]);
const withoutCode = (text) => text.replace(/^ *```[\s\S]*?^ *```/gm, '').replace(/`[^`\n]*`/g, '');

/** GitHub's heading anchors. */
function anchorsOf(file) {
  const seen = new Map();
  return new Set(
    [...read(file).replace(/^ *```[\s\S]*?^ *```/gm, '').matchAll(/^#+ +(.+)$/gm)].map(([, heading]) => {
      const slug = heading.toLowerCase().replace(/[`*]/g, '').replace(/[^\p{L}\p{N}\s_-]/gu, '').replace(/ /g, '-');
      const n = seen.get(slug) || 0;
      seen.set(slug, n + 1);
      return n === 0 ? slug : `${slug}-${n}`;
    }),
  );
}

describe('Documentation', () => {
  it('has no broken links or anchors between files', () => {
    const broken = [];
    for (const file of files) {
      const repoUrl = /^https:\/\/github\.com\/skad0\/spatial-check\/blob\/main\//;
      for (const [, link] of withoutCode(read(file)).matchAll(/\]\(([^)\s]+)\)/g)) {
        const isRepoLink = repoUrl.test(link);
        if (!isRepoLink && /^[a-z]+:/i.test(link)) continue;
        const [target, anchor] = link.replace(repoUrl, '').split('#');
        const resolved = target ? path.normalize(isRepoLink ? target : path.join(path.dirname(file), target)) : file;
        if (!fs.existsSync(path.join(root, resolved))) broken.push(`${file}: ${link}`);
        else if (anchor && resolved.endsWith('.md') && !anchorsOf(resolved).has(anchor)) broken.push(`${file}: ${link}`);
      }
    }
    assert.deepEqual(broken, []);
  });

  it('documents every flag, and no flag that does not exist', () => {
    const cli = read('docs/CLI.md');
    const documented = new Set([...cli.matchAll(/--([a-z][a-z-]+)/g)].map((m) => m[1]));
    const actual = new Set([CORE_FLAGS, STATEFLOW_FLAGS].flatMap((commands) => Object.values(commands).flatMap(Object.keys)));
    documented.delete('with-deps'); // playwright's
    assert.deepEqual([...documented].sort(), [...actual].sort());
  });

  it('documents every rule and only real thresholds', () => {
    const rules = read('docs/RULES.md');
    for (const kind of [...AUDIT_KINDS, ...DIFF_KINDS]) assert.ok(rules.includes(`\`${kind}\``), kind);
    const options = { ...DEFAULT_AUDIT_OPTIONS, ...DEFAULT_DIFF_OPTIONS };
    const thresholds = [...rules.matchAll(/`(\w+(?:Px|Ratio))`\)? \(?(\d+(?:\.\d+)?)/g)];
    assert.ok(thresholds.length >= 12, `found only ${thresholds.length} documented thresholds`);
    for (const [, name, value] of thresholds) assert.equal(options[name], Number(value), name);
  });

  it('documents every MCP tool', () => {
    for (const { name } of [...MCP_TOOLS, ...STATEFLOW_MCP_TOOLS]) assert.ok(read('docs/CLI.md').includes(`\`${name}\``), name);
  });

  it('imports only what the packages export', async () => {
    const importRe = /import\s*\{([^}]+)\}\s*from\s*'(@spatial-check\/[^']+)'/g;
    for (const file of files) {
      const code = ['js', 'ts'].flatMap((lang) => codeBlocks(read(file), lang)).join('\n');
      for (const [, names, module] of code.matchAll(importRe)) {
        const exported = await import(module);
        for (const name of names.split(',').map((n) => n.trim()).filter(Boolean)) {
          assert.ok(name in exported, `${file}: ${module} does not export ${name}`);
        }
      }
    }
  });

  it('mentions every public export of core and stateflow in the API reference', async () => {
    const api = read('docs/API.md');
    for (const module of ['@spatial-check/core', '@spatial-check/core/playwright', '@spatial-check/stateflow']) {
      const missing = Object.keys(await import(module)).filter((name) => !new RegExp(`\\b${name}\\b`).test(api));
      assert.deepEqual(missing, [], module);
    }
  });

  it('shows only .ui specs that parse', () => {
    let checked = 0;
    for (const file of files) {
      for (const block of codeBlocks(read(file), 'text').filter((b) => b.startsWith('app '))) {
        const { validation } = parseStateflow(block);
        assert.deepEqual(validation, { valid: true, errors: [], warnings: [] }, file);
        checked++;
      }
    }
    assert.ok(checked >= 3, `expected specs in at least three documents, found ${checked}`);
  });
});
