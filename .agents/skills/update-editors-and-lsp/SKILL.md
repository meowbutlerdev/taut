---
name: update-editors-and-lsp
description: >
  Updates TAUT's Universal LSP server (@taut-format/lsp), Tree-sitter grammar, VS Code/Cursor extension, and Zed extension in sync with Spec v1.1.
  Use when modifying packages/lsp/, editors/tree-sitter-taut/, editors/vscode/, or editors/zed/.
  Do not use for core parser/serializer ports across Python, Rust, Go, or Swift (use sync-polyglot-implementations) or release version bumps (use lockstep-release).
---

# Update Editors, Tree-sitter Grammar & Universal LSP

## Goal
Keep `@taut-format/lsp`, `editors/tree-sitter-taut`, `editors/vscode`, and `editors/zed` aligned with TAUT Spec v1.1 syntax, diagnostics, formatting, and CI checks.

## Prerequisites
- Read `docs/adr/0011-ide-extension-architecture.md` and `docs/adr/0012-universal-lsp-and-zed-extension.md`.
- Read `packages/lsp/package.json`, `editors/tree-sitter-taut/grammar.js`, and `.github/workflows/ci.yml`.
- Confirm whether a syntax change requires updating `spec/grammar.ebnf` first (follow `spec-first-syntax-change` if so).

## Workflow
1. **Update Tree-sitter grammar (`editors/tree-sitter-taut/`):** Edit `grammar.js`, highlight/outline/bracket queries in `queries/`, and corpus cases in `test/`. Run `(cd editors/tree-sitter-taut && npx --yes tree-sitter-cli test)` to confirm zero conflicts and passing corpus tests.
2. **Update Universal LSP (`packages/lsp/`):** Keep `@taut-format/lsp` zero-dependency (relying only on `@taut-format/core`) and verify diagnostics, canonical formatting, `$hash` hover/go-to-definition, document outline, and completions via `pnpm --filter @taut-format/lsp test`.
3. **Update VS Code / Cursor extension (`editors/vscode/`):** Sync TextMate grammar under `syntaxes/`, extension logic under `src/`, and verify bundling via `pnpm --filter @taut-format/vscode build` (or workspace `pnpm build`). Do not commit `.vsix` binaries.
4. **Update Zed extension (`editors/zed/`):** Sync `languages/`, `grammars/`, and `src/` with `tree-sitter-taut` and `@taut-format/lsp`.

## Constraints
- Note that `editors/tree-sitter-taut` is intentionally excluded from `pnpm-workspace.yaml` (`!editors/tree-sitter-taut`)—always test it directly in its directory.
- Do not commit generated `.vsix` packages or `editors/zed/target/` build artifacts.
- Keep `LSP_VERSION` in `packages/lsp/src/server.ts` and editor manifests untouched during normal PRs (Lockstep bumps happen only in `lockstep-release`).

## Verification Checklist
- [ ] `pnpm typecheck && pnpm build && pnpm test` pass across the workspace.
- [ ] `(cd editors/tree-sitter-taut && npx --yes tree-sitter-cli test)` passes.
- [ ] No untracked `.vsix`, `dist/`, or `target/` artifacts are staged.
