# AGENTS.md

## Project Overview
- **Purpose:** TAUT (*Token-Aligned Unified Text*, `.taut`) is a Spec-First, LLM-token-efficient, lossless JSON-equivalent serialization format with 1-byte LL(1) linear parsing, indentation-free CFG/GBNF compatibility, streaming truncation recovery, and polyglot implementations.
- **Tech Stack:** TypeScript 5.7 (strict ESM, `pnpm@12.26.0`, Node.js >=20, Vitest) monorepo (`packages/{core,schema-gbnf,cli,mcp,ai,lsp}`, `apps/playground`, `benchmarks`, `editors/{vscode,zed,tree-sitter-taut}`) plus native implementations in Python 3.10+, Rust, Go 1.22+, and Swift.
- **Entry Points:**
  - `spec/grammar.ebnf` & `spec/taut.gbnf` — Authoritative formal syntax and constrained-decoding grammar.
  - `packages/core/src/index.ts` — Reference `@taut-format/core` public API (`stringify`, `parse`, `parseCore`, `parseWithRecovery`, `format`, `recover`, `applyPatch`, `TautStreamParser`).
  - `spec/conformance/README.md` — Language-neutral conformance test vector suite (115 vectors).

## Commands
Run these commands to verify changes before finishing any task:
- **Install:** `pnpm install --frozen-lockfile` (or `pnpm install`)
- **Dev:** `pnpm --filter @taut-format/playground dev` (local 3-pane web playground)
- **Typecheck / Build:** `pnpm typecheck && pnpm build`
- **Test (TS workspace):** `pnpm test` (single package: `pnpm --filter @taut-format/core test`)
- **Test (Polyglot & Grammar):**
  - Python: `(cd packages/python && PYTHONPATH=src:tests python3 -m unittest discover -s tests -v)`
  - Rust: `cargo test --manifest-path packages/rust/Cargo.toml`
  - Go: `(cd packages/go && go test -v ./...)`
  - Swift: `(cd packages/swift && swift test)`
  - Tree-sitter: `(cd editors/tree-sitter-taut && npx --yes tree-sitter-cli test)`
- **Lint & Format:** None configured; enforce strict TypeScript (`strict: true`) via `pnpm typecheck`.

## Architecture & Conventions
- **Spec-First Invariant:** Never change syntax or semantics in code first. Update `docs/adr/` → `spec/grammar.ebnf` & `spec/taut.gbnf` → `spec/EDGE_CASES.md` & `spec/conformance/` before updating implementations.
- **Core Technical Invariants:** (1) 1-byte LL(1) lookahead with $O(N)$ linear parsing and zero backtracking regexes; (2) pure indentation-free CFG; (3) lossless JSON 6-type 1:1 round-trip (`-0` normalized to `0`, no comments in core); (4) permissive-order parser + strict canonical emitter; (5) `@taut-format/core` must have zero runtime dependencies and no Node/DOM-only APIs; (6) streaming truncation must recover all prior completed records.
- **Lockstep Versioning & Naming:** All packages across TS, Python, Rust, Go, VS Code, Zed, and Tree-sitter share one Lockstep SemVer version managed automatically by **Release Please** (`release-please-config.json` & `.github/workflows/release-please.yml`). Keep the main npm package name `@taut-format/core` and official feature names (`Hybrid Table`, `Table Append (@path[+])`, `Tail Sub-Section (@path[.])`, `EOF Sentinel (@.)`).
- **Commits & Releases:** Branch off `main` and target PRs to `main` (`main` is protected; all changes merge via PR after required CI checks pass). Use English [Conventional Commits](https://www.conventionalcommits.org/) (`feat`, `spec`, `fix`, `perf`, `deprecated`, `removed`, `security`, `docs`, `refactor`, `test`, `bench`, `chore`, `ci`, `build`; subject <72 chars). Package versions and `CHANGELOG.md` are automatically managed by Release Please—do not edit them manually unless explicitly requested. Keep `spec/` and `docs/adr/` English-only; localized READMEs live in `docs/i18n/`.
- **Docs Links:** For links to files, sections, or images within this repository in public markdown docs, use absolute GitHub URLs (`https://github.com/meowbutlerdev/taut/...`) instead of relative paths so they do not break on external registries. External third-party URLs (e.g., npm, PyPI, crates.io, Swift Package Index, VS Code Marketplace, official docs) should keep their own direct URLs.

## Boundaries
- **Always:**
  - Run `pnpm typecheck && pnpm build && pnpm test` (plus affected polyglot/tree-sitter suites) before concluding.
  - Keep changes scoped to the requested task; verify conformance parity across all touched languages.
  - Read existing ADRs in `docs/adr/` and sibling language implementations before changing behavior.
  - Keep `README.md`, all localized README variants (`docs/i18n/README.*.md`, if present), and `skills/taut-format/SKILL.md` in sync whenever public SDK APIs, CLI flags, or `.taut` syntax examples change.
- **Ask First:**
  - Changing TAUT syntax, canonical form, GBNF grammar, or frozen v1.x public API signatures.
  - Adding runtime dependencies to any package (especially `@taut-format/core`, which must stay zero-dependency).
  - Modifying `.github/workflows/` or Release Please configuration files.
- **Never:**
  - Manually edit package version numbers or `CHANGELOG.md` (managed automatically by Release Please).
  - Commit secrets, `node_modules/`, build outputs (`dist/`, `target/`, `*.vsix`), or local-only workspace notes.
  - Bypass failing conformance, fuzz, or typecheck suites (`@ts-ignore`, skipped vectors).
  - Commit directly to `main` or modify `spec/conformance/` vectors without updating the matching ADR and grammar.

## Skills & Further Context
Load internal development skills under `.agents/skills/` only when performing their specific workflow:
- `spec-first-syntax-change` — Proposing and implementing a grammar, canonical-form, or data-model change in Spec-First order.
- `sync-polyglot-implementations` — Propagating core behavior and conformance vectors across TS, Python, Rust, Go, and Swift.
- `update-editors-and-lsp` — Updating `@taut-format/lsp`, `editors/tree-sitter-taut`, VS Code, and Zed extensions.
- `lockstep-release` — Synchronizing Lockstep versions across all 18 manifests/constants and validating release readiness.

Additional references:
- Public user integration cheatsheet (for external consumers, not repo development): `skills/taut-format/SKILL.md`
- See [CONTRIBUTING.md](https://github.com/meowbutlerdev/taut/blob/main/CONTRIBUTING.md) and [SECURITY.md](https://github.com/meowbutlerdev/taut/blob/main/SECURITY.md).
