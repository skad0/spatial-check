import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  assertBumpAllowsBreaking,
  mergeUnreleasedNotes,
  renderChangelogEntry,
  sectionsFromCommits,
  updateChangelogContent,
} from './release.mjs';

const BREAKING = 'Breaking changes';

describe('Changelog generator', () => {
  it('collects breaking changes from the ! marker and from footers', () => {
    const sections = sectionsFromCommits([
      { subject: 'fix(cli)!: reject unknown flags', hash: 'a1', body: 'Closes #1' },
      {
        subject: 'feat(runner)!: run once per viewport',
        hash: 'b2',
        body: 'Details.\n\nBREAKING CHANGE: flows take longer;\nset fewer viewports.\n\nCloses #2\nCo-Authored-By: X <x@y.z>',
      },
      { subject: 'feat: plain', hash: 'c3', body: 'BREAKING CHANGE: first\nBREAKING CHANGE: second\nCloses #3' },
      { subject: 'ci: internal', hash: 'd4', body: '' },
      { subject: 'no type at all', hash: 'e5', body: '' },
    ]);
    assert.deepEqual(sections[BREAKING], [
      '- **cli:** reject unknown flags (a1)',
      '- **runner:** flows take longer; set fewer viewports. (b2)',
      '- first (c3)',
      '- second (c3)',
    ]);
    assert.deepEqual(sections.Added, ['- **runner:** run once per viewport (b2)', '- plain (c3)']);
    assert.deepEqual(sections.Fixed, [], 'a change is not listed twice');
    assert.deepEqual(sections.Changed, ['- no type at all (e5)']);
  });

  it('moves hand-written [Unreleased] notes into the release, breaking changes first', () => {
    const changelog = '# Changelog\n\n## [Unreleased]\n\nBig release.\n\n### Breaking changes\n- by hand\n  with detail\n\n## [0.2.0] - 2026-01-01\n\n### Added\n- old\n\n[Unreleased]: u\n[0.2.0]: v\n';
    const release = mergeUnreleasedNotes(
      sectionsFromCommits([{ subject: 'fix!: generated', hash: 'a1' }, { subject: 'feat: new', hash: 'b2' }]),
      'Big release.\n\n### Breaking changes\n- by hand\n  with detail',
    );
    const entry = renderChangelogEntry('0.3.0', '2026-02-02', release);
    assert.equal(
      entry,
      '## [0.3.0] - 2026-02-02\n\nBig release.\n\n### Breaking changes\n- by hand\n  with detail\n- generated (a1)\n\n### Added\n- new (b2)\n',
    );
    const updated = updateChangelogContent(changelog, '0.3.0', 'v0.2.0', entry);
    assert.match(updated, /## \[Unreleased\]\n\n## \[0\.3\.0\] - 2026-02-02\n\nBig release\./);
    assert.equal(updated.match(/by hand/g).length, 1);
    assert.match(updated, /- new \(b2\)\n\n## \[0\.2\.0\]/);
    assert.match(updated, /^\[0\.3\.0\]: .*compare\/v0\.2\.0\.\.\.v0\.3\.0$/m);
    assert.throws(() => mergeUnreleasedNotes(sectionsFromCommits([]), '### Breking\n- x'), /Unknown section "### Breking"/);
  });

  it('refuses a version bump that hides breaking changes', () => {
    const breaking = sectionsFromCommits([{ subject: 'fix!: x', hash: 'a' }]);
    assert.throws(() => assertBumpAllowsBreaking('0.2.0', '0.2.1', breaking), /Release a minor version/);
    assert.throws(() => assertBumpAllowsBreaking('1.2.0', '1.3.0', breaking), /Release a major version/);
    assert.doesNotThrow(() => assertBumpAllowsBreaking('0.2.0', '0.3.0', breaking));
    assert.doesNotThrow(() => assertBumpAllowsBreaking('0.2.0', '0.2.1', sectionsFromCommits([{ subject: 'fix: x', hash: 'a' }])));
  });
});
