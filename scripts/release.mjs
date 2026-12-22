#!/usr/bin/env node
// Zero-dependency 1-click release & Keep a Changelog 1.1.0 generator for spatial-check + Stateflow.
//
// Usage:
//   npm run release -- <patch|minor|major|X.Y.Z> [--dry-run] [--skip-tests] [--push] [--publish] [--npm] [--crates]
//   npm run publish:npm [-- --dry-run]                 # build WASM & publish current version of all 6 npm packages
//   npm run publish:crates [-- --dry-run]              # publish current version of crates/spatial-check
//   npm run publish:all [-- --dry-run]                 # publish both npm + crates.io for current version
//   node scripts/release.mjs --extract-notes 0.2.0     # print CHANGELOG.md section for GitHub Release
//   node scripts/release.mjs --check-pack              # dry-run npm pack & cargo package without bumping

import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const REPO_URL = 'https://github.com/skad0/spatial-check';

// Topological npm publish order (strictly acyclic!)
const NPM_PACKAGES = [
  'packages/spatial-check',
  'packages/stateflow',
  'packages/drivers/driver-web',
  'packages/drivers/driver-android',
  'packages/drivers/driver-ios',
  'packages/drivers/driver-desktop',
];

const CARGO_TOML = path.join(ROOT, 'crates/spatial-check/Cargo.toml');
const CHANGELOG_PATH = path.join(ROOT, 'CHANGELOG.md');
const ROOT_PKG_PATH = path.join(ROOT, 'package.json');

function run(cmd, args, opts = {}) {
  return execFileSync(cmd, args, { cwd: ROOT, encoding: 'utf8', stdio: opts.stdio || 'pipe', ...opts });
}

function findCargo() {
  const candidates = [process.env.CARGO_BIN, 'cargo', path.join(process.env.HOME || '', '.cargo/bin/cargo')].filter(Boolean);
  for (const bin of candidates) {
    try {
      execFileSync(bin, ['--version'], { stdio: 'ignore' });
      return bin;
    } catch {
      // try next
    }
  }
  return null;
}

function bumpSemver(current, bumpArg) {
  if (/^\d+\.\d+\.\d+(-[0-9A-Za-z.-]+)?$/.test(bumpArg)) return bumpArg;
  const m = /^(\d+)\.(\d+)\.(\d+)/.exec(current);
  if (!m) throw new Error(`Invalid current version "${current}"`);
  let [major, minor, patch] = [Number(m[1]), Number(m[2]), Number(m[3])];
  if (bumpArg === 'major') return `${major + 1}.0.0`;
  if (bumpArg === 'minor') return `${major}.${minor + 1}.0`;
  if (bumpArg === 'patch') return `${major}.${minor}.${patch + 1}`;
  throw new Error(`Expected <patch|minor|major|X.Y.Z>, got "${bumpArg}"`);
}

function getLastTag() {
  try {
    return run('git', ['describe', '--tags', '--abbrev=0', '--match', 'v*']).trim();
  } catch {
    return null;
  }
}

const BREAKING = 'Breaking changes';
const SECTION_NAMES = [BREAKING, 'Added', 'Changed', 'Deprecated', 'Removed', 'Fixed', 'Security'];
const SECTION_BY_TYPE = { feat: 'Added', fix: 'Fixed', security: 'Security', deprecate: 'Deprecated', remove: 'Removed' };
/** Commits that change nothing for users of the packages. */
const INTERNAL_TYPES = new Set(['ci', 'test', 'chore', 'style']);

function emptySections() {
  return Object.fromEntries(SECTION_NAMES.map((name) => [name, []]));
}

/**
 * Sort commits (`{ subject, hash, body }`) into changelog sections.
 *
 * A breaking change is a `!` before the colon, a `BREAKING CHANGE:` footer, or both. The footer says
 * what users must do, so it is listed next to the ordinary entry; without one the subject is moved.
 */
export function sectionsFromCommits(commits) {
  const sections = emptySections();
  for (const { subject, hash, body = '' } of commits) {
    const m = /^([a-z]+)(?:\(([^)]+)\))?(!)?:\s+(.+)$/i.exec(subject);
    const type = m ? m[1].toLowerCase() : '';
    const scope = m?.[2] ? `**${m[2]}:** ` : '';
    const entry = (text) => `- ${scope}${text} (${hash})`;
    const text = m ? m[4] : subject;

    // Each footer runs until a blank line or the next `Token: value` trailer.
    const notes = [...body.matchAll(/^BREAKING[ -]CHANGE:\s*([\s\S]*?)(?=\n\s*\n|\n[A-Za-z][\w-]*(?: CHANGE)?:\s|\n(?:Closes|Refs) #|$(?![\s\S]))/gm)];
    for (const [, note] of notes) sections[BREAKING].push(entry(note.replace(/\s+/g, ' ').trim()));
    if (m?.[3] && notes.length === 0) sections[BREAKING].push(entry(text));
    else if (!INTERNAL_TYPES.has(type)) sections[SECTION_BY_TYPE[type] || 'Changed'].push(entry(text));
  }
  return sections;
}

function collectCommits(sinceTag) {
  const range = sinceTag ? `${sinceTag}..HEAD` : 'HEAD';
  const raw = run('git', ['log', range, '--no-merges', '--pretty=format:%s%x1f%h%x1f%b%x1e']);
  return raw
    .split('\x1e')
    .map((record) => record.trim().split('\x1f'))
    .filter(([subject]) => subject)
    .map(([subject, hash, body]) => ({ subject, hash, body }));
}

const UNRELEASED = '## [Unreleased]';

/** Split CHANGELOG.md around the text written under `## [Unreleased]`. */
function splitUnreleased(changelog) {
  const start = changelog.indexOf(UNRELEASED);
  if (start === -1) throw new Error(`CHANGELOG.md missing "${UNRELEASED}" heading`);
  const bodyStart = start + UNRELEASED.length;
  const next = changelog.slice(bodyStart).search(/^(?:## \[|\[Unreleased\]:)/m);
  const bodyEnd = next === -1 ? changelog.length : bodyStart + next;
  return { head: changelog.slice(0, bodyStart), notes: changelog.slice(bodyStart, bodyEnd).trim(), tail: changelog.slice(bodyEnd) };
}

/** Put hand-written `[Unreleased]` entries ahead of the generated ones, section by section. */
export function mergeUnreleasedNotes(sections, notes) {
  const merged = emptySections();
  const [intro, ...blocks] = `\n${notes}`.split(/^### /m);
  for (const block of blocks) {
    const [heading, ...lines] = block.split('\n');
    const name = SECTION_NAMES.find((n) => n.toLowerCase() === heading.trim().toLowerCase());
    if (!name) throw new Error(`Unknown section "### ${heading.trim()}" under ${UNRELEASED} (use: ${SECTION_NAMES.join(', ')})`);
    const text = lines.join('\n').trim();
    if (text) merged[name].push(text);
  }
  for (const name of SECTION_NAMES) merged[name].push(...sections[name]);
  return { intro: intro.trim(), sections: merged };
}

export function renderChangelogEntry(version, dateStr, { intro = '', sections }) {
  const lines = [`## [${version}] - ${dateStr}`, ''];
  if (intro) lines.push(intro, '');
  for (const name of SECTION_NAMES) {
    if (sections[name].length > 0) lines.push(`### ${name}`, ...sections[name], '');
  }
  if (lines.length === 2) lines.push('### Changed', '- Maintenance release.', '');
  return lines.join('\n');
}

/** Insert the release under an emptied `[Unreleased]` heading and update the compare links. */
export function updateChangelogContent(existing, nextVersion, prevTag, entryText) {
  const { head, tail } = splitUnreleased(existing);
  const updated = `${head}\n\n${entryText.trimEnd()}\n\n${tail.trimStart()}`;
  const unreleasedLink = `[Unreleased]: ${REPO_URL}/compare/v${nextVersion}...HEAD`;
  const versionLink = prevTag
    ? `[${nextVersion}]: ${REPO_URL}/compare/${prevTag}...v${nextVersion}`
    : `[${nextVersion}]: ${REPO_URL}/releases/tag/v${nextVersion}`;
  if (/^\[Unreleased\]:.*$/m.test(updated)) {
    return updated.replace(/^\[Unreleased\]:.*$/m, `${unreleasedLink}\n${versionLink}`);
  }
  return `${updated.trimEnd()}\n\n${unreleasedLink}\n${versionLink}\n`;
}

/** Breaking changes need at least a minor bump while the version is 0.x, and a major one after. */
export function assertBumpAllowsBreaking(current, next, sections) {
  if (sections[BREAKING].length === 0) return;
  const [major, minor] = current.split('.');
  const [nextMajor, nextMinor] = next.split('.');
  const isEnough = nextMajor !== major || (major === '0' && nextMinor !== minor);
  if (!isEnough) {
    throw new Error(
      `v${next} would hide ${sections[BREAKING].length} breaking change(s). Release a ${major === '0' ? 'minor' : 'major'} version instead.`,
    );
  }
}

export function extractReleaseNotes(version) {
  const cleanVer = String(version || '').replace(/^v/, '');
  const content = fs.readFileSync(CHANGELOG_PATH, 'utf8');
  const escaped = cleanVer.replace(/\./g, '\\.');
  const re = new RegExp(`^## \\[${escaped}\\][^\\n]*\\n([\\s\\S]*?)(?=^## \\[|^\\[Unreleased\\]:|$(?![\\r\\n]))`, 'm');
  const m = re.exec(content);
  return m ? m[1].trim() : `Release v${cleanVer}`;
}

function updateVersionsInFiles(nextVersion, dryRun) {
  const rootPkg = JSON.parse(fs.readFileSync(ROOT_PKG_PATH, 'utf8'));
  const workspaceNames = new Set();

  for (const rel of NPM_PACKAGES) {
    const p = JSON.parse(fs.readFileSync(path.join(ROOT, rel, 'package.json'), 'utf8'));
    workspaceNames.add(p.name);
  }

  rootPkg.version = nextVersion;
  if (!dryRun) fs.writeFileSync(ROOT_PKG_PATH, JSON.stringify(rootPkg, null, 2) + '\n', 'utf8');

  for (const rel of NPM_PACKAGES) {
    const pkgPath = path.join(ROOT, rel, 'package.json');
    const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8'));
    pkg.version = nextVersion;
    for (const depField of ['dependencies', 'peerDependencies', 'optionalDependencies']) {
      if (!pkg[depField]) continue;
      for (const name of Object.keys(pkg[depField])) {
        if (workspaceNames.has(name)) {
          pkg[depField][name] = `^${nextVersion}`;
        }
      }
    }
    if (!dryRun) fs.writeFileSync(pkgPath, JSON.stringify(pkg, null, 2) + '\n', 'utf8');
  }

  const cargoRaw = fs.readFileSync(CARGO_TOML, 'utf8');
  const updatedCargo = cargoRaw.replace(/^version\s*=\s*"[^"]+"/m, `version = "${nextVersion}"`);
  if (!dryRun) fs.writeFileSync(CARGO_TOML, updatedCargo, 'utf8');
}

function syncPackageMetaFiles() {
  const licensePath = path.join(ROOT, 'LICENSE');
  for (const rel of NPM_PACKAGES) {
    fs.copyFileSync(licensePath, path.join(ROOT, rel, 'LICENSE'));
  }
}

function cleanupCopiedLicenses() {
  for (const rel of NPM_PACKAGES) {
    const p = path.join(ROOT, rel, 'LICENSE');
    if (fs.existsSync(p)) fs.unlinkSync(p);
  }
}

function verifyPackDryRun(cargoBin) {
  console.log('\n[check] Verifying npm tarballs (`npm pack --dry-run`)...');
  syncPackageMetaFiles();
  try {
    for (const rel of NPM_PACKAGES) {
      const out = run('npm', ['pack', '--dry-run'], { cwd: path.join(ROOT, rel) });
      const lastLine = out.trim().split('\n').pop();
      console.log(`  ok: ${rel} -> ${lastLine}`);
    }
  } finally {
    cleanupCopiedLicenses();
  }

  if (cargoBin) {
    console.log('\n[check] Verifying Rust crate packaging (`cargo package --list --allow-dirty`)...');
    const files = run(cargoBin, ['package', '--list', '--allow-dirty', '-p', 'spatial-check']);
    console.log(`  ok: crates/spatial-check (${files.trim().split('\n').length} files)`);
  }
}

function isCratePublished(name, version) {
  try {
    // Sparse index: one JSON object per published version.
    const index = run('curl', ['-fsS', `https://index.crates.io/${name.slice(0, 2)}/${name.slice(2, 4)}/${name}`]);
    return index.trim().split('\n').some((line) => JSON.parse(line).vers === version);
  } catch {
    return false; // Unknown: let `cargo publish` decide.
  }
}

function publishRegistries({ doNpm, doCrates, dryRun, cargoBin }) {
  if (doNpm) {
    if (cargoBin) {
      console.log('\nBuilding fresh spatial_check.wasm before npm publish...');
      run(cargoBin, ['build', '--release', '--target', 'wasm32-unknown-unknown', '--lib'], { stdio: 'inherit' });
      fs.mkdirSync(path.join(ROOT, 'packages/spatial-check/wasm'), { recursive: true });
      fs.copyFileSync(
        path.join(ROOT, 'target/wasm32-unknown-unknown/release/spatial_check.wasm'),
        path.join(ROOT, 'packages/spatial-check/wasm/spatial_check.wasm'),
      );
    }
    console.log(`\nPublishing 6 npm packages in topological order${dryRun ? ' (DRY RUN)' : ''}...`);
    syncPackageMetaFiles();
    try {
      for (const rel of NPM_PACKAGES) {
        const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, rel, 'package.json'), 'utf8'));
        let alreadyPublished = false;
        try {
          const existing = run('npm', ['view', `${pkg.name}@${pkg.version}`, 'version']).trim();
          alreadyPublished = existing === pkg.version;
        } catch {
          alreadyPublished = false;
        }
        if (alreadyPublished) {
          console.log(`  skipping ${pkg.name}@${pkg.version} (already published on npm)`);
          continue;
        }
        console.log(`  ${dryRun ? 'dry-run' : 'publishing'} ${pkg.name}@${pkg.version}...`);
        // Provenance needs the OIDC token that only a CI runner has.
        const provenance = process.env.GITHUB_ACTIONS ? ['--provenance'] : [];
        const pubArgs = ['publish', '--access', 'public', ...provenance, ...(dryRun ? ['--dry-run'] : [])];
        run('npm', pubArgs, { cwd: path.join(ROOT, rel), stdio: 'inherit' });
      }
    } finally {
      cleanupCopiedLicenses();
    }
  }

  if (doCrates) {
    if (!cargoBin) throw new Error('cargo not found for crates.io publish');
    const version = /^version\s*=\s*"([^"]+)"/m.exec(fs.readFileSync(CARGO_TOML, 'utf8'))[1];
    if (!dryRun && isCratePublished('spatial-check', version)) {
      console.log(`\nskipping crate spatial-check@${version} (already published on crates.io)`);
      return;
    }
    console.log(`\nPublishing crates/spatial-check to crates.io${dryRun ? ' (DRY RUN)' : ''}...`);
    const cargoArgs = ['publish', '-p', 'spatial-check', ...(dryRun ? ['--dry-run', '--allow-dirty'] : [])];
    run(cargoBin, cargoArgs, { stdio: 'inherit' });
  }
}

function main() {
  const args = process.argv.slice(2);
  if (args.includes('--help') || args.includes('-h')) {
    console.log(`Usage:
  npm run release -- <patch|minor|major|X.Y.Z> [--dry-run] [--skip-tests] [--push] [--publish] [--npm] [--crates]
  npm run publish:npm [-- --dry-run]
  npm run publish:crates [-- --dry-run]
  npm run publish:all [-- --dry-run]
  node scripts/release.mjs --check-pack
  node scripts/release.mjs --extract-notes <X.Y.Z>`);
    return;
  }

  const extractIdx = args.indexOf('--extract-notes');
  if (extractIdx >= 0) {
    console.log(extractReleaseNotes(args[extractIdx + 1]));
    return;
  }

  const cargoBin = findCargo();
  if (args.includes('--check-pack')) {
    verifyPackDryRun(cargoBin);
    return;
  }

  const dryRun = args.includes('--dry-run');
  const skipTests = args.includes('--skip-tests');
  const doPush = args.includes('--push');
  const doPublishAll = args.includes('--publish');
  const doNpm = doPublishAll || args.includes('--npm');
  const doCrates = doPublishAll || args.includes('--crates');

  if (args.includes('--publish-only')) {
    if (!doNpm && !doCrates) {
      throw new Error('--publish-only requires --npm, --crates, or --publish');
    }
    if (!skipTests) {
      run('npm', ['test'], { stdio: 'inherit' });
      if (cargoBin) run(cargoBin, ['test'], { stdio: 'inherit' });
    }
    publishRegistries({ doNpm, doCrates, dryRun, cargoBin });
    console.log(`\nDone! ${dryRun ? 'Dry-run publish succeeded.' : 'Published current version.'}`);
    return;
  }

  const bumpArg = args.find((a) => !a.startsWith('--'));

  if (!bumpArg) {
    throw new Error('Specify a version bump: patch | minor | major | X.Y.Z (or use --check-pack / --extract-notes)');
  }

  const rootPkg = JSON.parse(fs.readFileSync(ROOT_PKG_PATH, 'utf8'));
  const currentVersion = rootPkg.version;
  const nextVersion = bumpSemver(currentVersion, bumpArg);
  const prevTag = getLastTag();
  const today = new Date().toISOString().slice(0, 10);

  if (!dryRun) {
    const dirty = run('git', ['status', '--porcelain']).trim();
    if (dirty) {
      throw new Error(`Working tree is not clean. Commit or stash changes first:\n${dirty}`);
    }
  }

  console.log(`Release plan: v${currentVersion} -> v${nextVersion}${dryRun ? ' (DRY RUN)' : ''}`);
  console.log(`Commits since: ${prevTag || '(beginning of history)'}`);

  if (!skipTests) {
    console.log('\n[1/5] Running full JS/WASM/driver test suite...');
    run('npm', ['test'], { stdio: 'inherit' });
    if (cargoBin) {
      console.log('\n[1b/5] Building WASM core & running Rust cargo test...');
      run(cargoBin, ['test'], { stdio: 'inherit' });
      run(cargoBin, ['build', '--release', '--target', 'wasm32-unknown-unknown', '--lib'], { stdio: 'inherit' });
      if (!dryRun) {
        fs.mkdirSync(path.join(ROOT, 'packages/spatial-check/wasm'), { recursive: true });
        fs.copyFileSync(
          path.join(ROOT, 'target/wasm32-unknown-unknown/release/spatial_check.wasm'),
          path.join(ROOT, 'packages/spatial-check/wasm/spatial_check.wasm'),
        );
      }
    }
  }

  console.log('\n[2/5] Generating Keep a Changelog 1.1.0 entry...');
  const existingChangelog = fs.readFileSync(CHANGELOG_PATH, 'utf8');
  const release = mergeUnreleasedNotes(sectionsFromCommits(collectCommits(prevTag)), splitUnreleased(existingChangelog).notes);
  assertBumpAllowsBreaking(currentVersion, nextVersion, release.sections);
  const entry = renderChangelogEntry(nextVersion, today, release);
  console.log('\n--- CHANGELOG PREVIEW ---\n' + entry + '-------------------------');

  const updatedChangelog = updateChangelogContent(existingChangelog, nextVersion, prevTag, entry);

  console.log('\n[3/5] Bumping versions across root, 6 npm packages & Cargo.toml...');
  updateVersionsInFiles(nextVersion, dryRun);
  if (!dryRun) {
    fs.writeFileSync(CHANGELOG_PATH, updatedChangelog, 'utf8');
    // Refresh lockfiles cleanly
    if (cargoBin) run(cargoBin, ['check', '--quiet']);
    run('npm', ['install', '--package-lock-only', '--offline', '--no-audit', '--no-fund']);
  }

  console.log('\n[4/5] Verifying npm & cargo package contents...');
  verifyPackDryRun(cargoBin);

  if (dryRun) {
    console.log(`\nDRY RUN complete. No files were modified. Run without --dry-run to cut v${nextVersion}.`);
    return;
  }

  console.log(`\n[5/5] Committing & tagging v${nextVersion}...`);
  run('git', ['add', 'package.json', 'package-lock.json', 'CHANGELOG.md', 'crates/spatial-check/Cargo.toml', 'Cargo.lock', ...NPM_PACKAGES.map((p) => `${p}/package.json`)]);
  run('git', ['commit', '-m', `chore(release): v${nextVersion}`], { stdio: 'inherit' });
  run('git', ['tag', '-a', `v${nextVersion}`, '-m', `Release v${nextVersion}`], { stdio: 'inherit' });

  if (doPush) {
    run('git', ['push', 'origin', 'main', '--follow-tags'], { stdio: 'inherit' });
  }

  publishRegistries({ doNpm, doCrates, dryRun: false, cargoBin });

  console.log(`\nDone! Release v${nextVersion} prepared.`);
  if (!doPush) {
    console.log(`Next: git push origin main --follow-tags   (triggers GitHub Actions publish workflow)`);
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url))) {
  try {
    main();
  } catch (err) {
    console.error(`release error: ${err.message}`);
    process.exitCode = 1;
  }
}
