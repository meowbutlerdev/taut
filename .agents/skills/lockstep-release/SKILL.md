---
name: lockstep-release
description: >
  Synchronizes TAUT's Lockstep SemVer version across all 18 package manifests and version constants checked by release CI, updates CHANGELOG.md, and verifies release readiness.
  Use when preparing a new vX.Y.Z release from dev to main or auditing version parity across packages/ and editors/.
  Do not use for routine feature/fix PRs against dev (maintainers bump versions only at release time).
---

# Prepare a Lockstep SemVer Release

## Goal
Align every package manifest and hardcoded version constant in the TAUT monorepo to the exact target SemVer `X.Y.Z` enforced by `.github/workflows/release.yml`, with `CHANGELOG.md` updated and all suites passing.

## Prerequisites
- Read `.github/workflows/release.yml` (the `Verify release tag matches Lockstep package versions` step is the source of truth).
- Read `CHANGELOG.md` and `packages/core/package.json`.
- Confirm all target changes are merged into `dev` and approved for release to `main`.

## Workflow
1. **Bump all 18 Lockstep version locations to `X.Y.Z`:**
   - 10 `package.json` files: `packages/{core,schema-gbnf,cli,mcp,ai,lsp}/package.json`, `apps/playground/package.json`, `editors/{vscode,tree-sitter-taut}/package.json`, `benchmarks/package.json`
   - `editors/tree-sitter-taut/tree-sitter.json` (`metadata.version`)
   - `packages/lsp/src/server.ts` (`export const LSP_VERSION = "X.Y.Z"`)
   - `editors/zed/extension.toml` (`version`) & `editors/zed/Cargo.toml` (`package.version`)
   - `packages/python/pyproject.toml` (`project.version`) & `packages/python/src/taut_format/__init__.py` (`__version__`)
   - `packages/rust/Cargo.toml` (`package.version`)
   - `packages/go/version.go` (`const Version = "X.Y.Z"`)
2. **Update `CHANGELOG.md`:** Document all user-facing spec, core, polyglot, CLI, MCP, AI, LSP, and editor changes under `## [X.Y.Z] - YYYY-MM-DD`.
3. **Run full verification:** Execute `pnpm install --frozen-lockfile && pnpm build && pnpm typecheck && pnpm test`, plus Python, Rust, Go, Swift, and Tree-sitter test suites.
4. **Release handoff (only after explicit user confirmation):** Merge `dev` → `main` and publish GitHub Release `vX.Y.Z` (triggers npm, PyPI, crates.io, and `.vsix` publishing).

## Constraints
- Never commit directly to `main` or push release tags without explicit user confirmation.
- Never omit any of the 18 version files—`.github/workflows/release.yml` fails immediately on any mismatch.
- Keep format Spec version (`Spec v1.1`) distinct from Lockstep implementation SemVer (`vX.Y.Z`).

## Verification Checklist
- [ ] All 18 Lockstep version locations equal `X.Y.Z`.
- [ ] `CHANGELOG.md` contains the `X.Y.Z` release entry.
- [ ] `pnpm build && pnpm typecheck && pnpm test` and polyglot suites pass.
- [ ] No stray `.vsix`, `dist/`, or `target/` artifacts are committed.
