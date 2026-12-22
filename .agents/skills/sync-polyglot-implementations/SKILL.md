---
name: sync-polyglot-implementations
description: >
  Propagates TAUT core parser, serializer, streaming recovery, patch, and conformance changes across TypeScript, Python, Rust, Go, and Swift implementations.
  Use when syncing core behavior or conformance vectors across packages/{core,python,rust,go,swift}.
  Do not use for editor/LSP/Tree-sitter changes (use update-editors-and-lsp) or release tagging (use lockstep-release).
---

# Sync Polyglot Implementations & Conformance

## Goal
Keep all five language implementations (`packages/core`, `packages/python`, `packages/rust`, `packages/go`, `packages/swift`) 100% compliant with `spec/conformance/` and CI checks.

## Prerequisites
- Read `packages/core/src/parser.ts` and `packages/core/src/serializer.ts` as the reference implementation.
- Read `.github/workflows/ci.yml` for the exact test commands run for each language.
- Read `packages/go/conformance_test.go` (or the target language's conformance harness) to see how `spec/conformance/` vectors are loaded.
- Confirm all target spec changes and conformance vectors are already passing in `@taut-format/core`.

## Workflow
1. **Verify TypeScript reference first:** Run `pnpm typecheck && pnpm build && pnpm test` from repo root to confirm `@taut-format/core` passes all conformance and fuzz tests.
2. **Port changes to each native package:**
   - Python: `packages/python/src/taut_format/` and `packages/python/tests/`
   - Rust: `packages/rust/src/` and `packages/rust/tests/`
   - Go: `packages/go/{parser,serializer,stream,patch,value,hash,error}.go` and `conformance_test.go`
   - Swift: `packages/swift/`
3. **Preserve language-neutral invariants:** Ensure every port preserves permissive-order parsing, canonical UTF-8/codepoint key sorting, `-0` → `0` normalization, absent key (`~`) vs. `null` distinction, and streaming truncation recovery.
4. **Run all available CI test commands:**
   - `(cd packages/python && PYTHONPATH=src:tests python3 -m unittest discover -s tests -v)`
   - `cargo test --manifest-path packages/rust/Cargo.toml`
   - `(cd packages/go && go test -v ./...)`
   - `(cd packages/swift && swift test)`
5. **If syntax changed:** Follow `update-editors-and-lsp` to update `editors/tree-sitter-taut`, `packages/lsp`, VS Code, and Zed.

## Constraints
- Never skip or weaken conformance vectors in any language harness to force a green build.
- Do not diverge error semantics or canonical formatting between languages.

## Verification Checklist
- [ ] `pnpm typecheck && pnpm build && pnpm test` pass.
- [ ] Python, Rust, Go, and Swift test commands pass for every modified implementation (note any toolchain unavailable locally).
- [ ] Zero untracked build outputs (`dist/`, `target/`, `__pycache__/`) are staged.
