# Releasing

One version covers six npm packages and the Rust crate. The release script bumps them all, writes the changelog from the commits, and tags.

## From your machine

```sh
npm login                          # needs publish rights on @spatial-check
cargo login                        # once per machine

npm run release:dry -- 0.3.0       # preview the changelog, change nothing
npm run release -- 0.3.0           # bump, write the changelog, commit and tag
npm run publish:all                # npm packages, then the crate
git push origin main --follow-tags # GitHub creates the release from the changelog
```

Publish before pushing the tag. The push starts the release workflow, which skips versions that are already published and creates the GitHub Release.

If publishing stops partway, fix the cause and run `npm run publish:all` again. It continues with what is missing.

## From GitHub

With the repository secrets `NPM_TOKEN` and `CARGO_REGISTRY_TOKEN` set, open **Actions → Release & Publish → Run workflow** and choose the version. It does all of the above, and adds npm provenance.

## The changelog

| In the commit | Goes to |
|---|---|
| `feat: …` | Added |
| `fix: …` | Fixed |
| `!` before the colon, or a `BREAKING CHANGE: …` footer | Breaking changes, listed first |
| `ci:`, `test:`, `chore:`, `style:` | Left out |
| anything else | Changed |

To explain something better than a commit can, write it under `## [Unreleased]` in [CHANGELOG.md](CHANGELOG.md), with the usual headings. It moves into the next release, ahead of the generated entries.

A release with breaking changes needs a minor bump while the version is 0.x, and a major one afterwards. The script refuses anything smaller.

## Before you release

CI must be green on `main`. To check what would be packed, run `node scripts/release.mjs --check-pack`.
