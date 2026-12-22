# Publishing & 1-Click Releases (npm + crates.io)

This repo is pre-configured to publish **6 npm packages** + **1 Rust crate** + **GitHub Releases** with automated [Keep a Changelog 1.1.0](https://keepachangelog.com/en/1.1.0/) generation.

## Packages Published (Topological Order)

1. **`@spatial-check/core`** (`packages/spatial-check` — JS engine + DOM probe + Playwright/CDP + bundled `spatial_check.wasm` + CLI + MCP)
2. **`@spatial-check/stateflow`** (`packages/stateflow` — `.ui` DSL parser, planners, runner, CLI + MCP)
3. **`@spatial-check/driver-web`**, **`@spatial-check/driver-android`**, **`@spatial-check/driver-ios`**, **`@spatial-check/driver-desktop`** (`packages/drivers/*`)
4. **`spatial-check`** on **crates.io** (`crates/spatial-check`)

---

## One-Time Setup (Before Your First Publish)

1. **Make the repo public** (required for npm `--provenance` and public crates.io links), or omit `--provenance` if keeping private.
2. **Check package name availability on npm & crates.io:**
   ```sh
   npm view @spatial-check/core version || echo "available"
   npm view @spatial-check/stateflow version || echo "available"
   cargo search spatial-check --limit 3
   ```
   *(Ensure you own the `@spatial-check` org on npmjs.com before publishing scoped packages.)*
3. **Add 2 GitHub Repository Secrets** (`Settings -> Secrets and variables -> Actions`):
   - `NPM_TOKEN` — npm Automation / Granular Access Token with publish permission (or configure npm Trusted Publishers via OIDC).
   - `CARGO_REGISTRY_TOKEN` — API token from `https://crates.io/settings/tokens` (`publish-new` + `publish-update`).
4. **Optional local git identity** (for clean commit/tag author metadata):
   ```sh
   git config user.name "Your Name"
   git config user.email "you@example.com"
   ```

---

Publishing is re-runnable: versions already on npm or crates.io are skipped, so a release that failed halfway can be re-run from the Actions tab.

Every push and pull request runs `.github/workflows/ci.yml` (Rust, unit on Node 20 and 26, browser, and React example suites). Release only from a green commit.

---

## 3 Ways to Publish a New Version

### Option A — True 1-Click in GitHub UI (Recommended)
Open **GitHub → Actions → `Release & Publish (npm + crates.io)` → Run workflow**, pick `patch` / `minor` / `major` (or `0.2.0`), and click **Run**.
GitHub Actions automatically runs all tests, builds `spatial_check.wasm`, generates the Keep a Changelog 1.1.0 section in `CHANGELOG.md`, bumps all 7 manifests in lockstep, tags `vX.Y.Z`, publishes to **npm** + **crates.io**, and creates the **GitHub Release**.

### Option B — 1-Command Local Cut → CI Publish
```sh
# Preview exact changelog, version bumps & tarballs without modifying anything
npm run release:dry -- patch

# Cut commit + Keep a Changelog entry + tag vX.Y.Z + push (triggers GitHub Actions publish)
npm run release -- patch --push
```

### Option C — Direct Local Publish (No CI)
```sh
npm login
cargo login

# Publish the current version (e.g. initial v0.1.0) without bumping:
npm run publish:npm -- --dry-run   # preview all 6 npm packages
npm run publish:npm                # publish all 6 npm packages in order (builds WASM + attaches LICENSE)
npm run publish:crates             # publish crates/spatial-check to crates.io
npm run publish:all                # publish both npm + crates.io

# Or bump version + generate CHANGELOG.md + tag + push + publish in 1 command:
npm run release -- patch --push --publish
```

### Dry-Run Packaging Check Anytime
```sh
node scripts/release.mjs --check-pack
```
