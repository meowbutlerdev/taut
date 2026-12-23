---
name: lockstep-release
description: >
  Audits TAUT's automated Release Please Lockstep configuration across all 18 package manifests and version constants, reviews Release Please PRs on main, or runs existing-tag release recovery.
  Use when adding a new package/editor to Lockstep versioning, auditing version parity across packages/ and editors/, reviewing a Release Please PR, or recovering a partially failed release.
  Do not use to manually bump package versions or edit CHANGELOG.md in routine PRs (Release Please manages them automatically on main).
---

# Manage a Lockstep SemVer Release (Release Please)

## Goal
Keep all Lockstep package manifests, version constants, `release-please-config.json`, `.release-please-manifest.json`, and `.github/workflows/release-please.yml` in sync under TAUT's `main`-only Release Please workflow.

## Prerequisites
- Read `release-please-config.json`, `.release-please-manifest.json`, and `.github/workflows/release-please.yml` (sources of truth for Lockstep targets and release publishing).
- Confirm all intended PRs are merged into `main` using English Conventional Commits (`feat:`, `spec:`, `fix:`, `perf:`, `deprecated:`, `removed:`, `security:`, etc.).

## Workflow
1. **Standard Release (Automated via Release Please):**
   - When Conventional Commits land on `main`, `.github/workflows/release-please.yml` opens or updates a `chore(release): X.Y.Z` Release PR that bumps root `package.json`, `.release-please-manifest.json`, `CHANGELOG.md`, and all 18 Lockstep `extra-files`:
     - 10 workspace `package.json` files: `packages/{core,schema-gbnf,cli,mcp,ai,lsp}/package.json`, `apps/playground/package.json`, `editors/{vscode,tree-sitter-taut}/package.json`, `benchmarks/package.json`
     - `editors/tree-sitter-taut/tree-sitter.json` (`metadata.version`)
     - `packages/lsp/src/server.ts` (`LSP_VERSION` via `// x-release-please-version`)
     - `editors/zed/extension.toml` (`version`) & `editors/zed/Cargo.toml` (`package.version`)
     - `packages/python/pyproject.toml` (`project.version`) & `packages/python/src/taut_format/__init__.py` (`__version__` via `# x-release-please-version`)
     - `packages/rust/Cargo.toml` (`package.version`)
     - `packages/go/version.go` (`Version` via `// x-release-please-version`)
   - Review the generated Release PR and verify CI passes.
   - Merging the Release PR into `main` triggers Release Please to tag `vX.Y.Z`, create the GitHub Release, verify all Lockstep versions and test suites, publish to npm, PyPI, crates.io, and `.vsix` (GitHub Release / Marketplace / Open VSX), and push the `packages/go/vX.Y.Z` Go submodule tag.
2. **Adding a New Package or Editor to Lockstep:**
   - Add the new manifest or `x-release-please-version` file to `release-please-config.json` (`packages["."]["extra-files"]`).
   - Add the matching version assertion to the `Verify release tag matches Lockstep package versions` step in `.github/workflows/release-please.yml`.
3. **Recovering an Already-Created Release:**
   - If a GitHub Release `vX.Y.Z` was created but a downstream verification or publish job failed, trigger `.github/workflows/release-please.yml` manually via **Actions → Release Please → Run workflow** with `tag_name=vX.Y.Z`.

## Constraints
- Never manually bump package versions or edit `CHANGELOG.md` in feature/fix PRs—let Release Please generate them.
- Never omit any Lockstep file from either `release-please-config.json` or `.github/workflows/release-please.yml`.
- Keep format Spec version (`Spec v1.1`) distinct from Lockstep implementation SemVer (`vX.Y.Z`).

## Verification Checklist
- [ ] `release-please-config.json` `extra-files` matches all targets checked in `.github/workflows/release-please.yml`.
- [ ] Generic source files (`server.ts`, `__init__.py`, `version.go`) retain their `x-release-please-version` comments.
- [ ] CI passes on the Release PR (`pnpm build && pnpm typecheck && pnpm test` and polyglot suites).
- [ ] No stray `.vsix`, `dist/`, or `target/` artifacts are committed.
