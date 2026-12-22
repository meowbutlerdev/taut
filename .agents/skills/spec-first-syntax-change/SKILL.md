---
name: spec-first-syntax-change
description: >
  Proposes and implements a TAUT syntax, canonical-form, or data-model change strictly in Spec-First order (ADR, EBNF/GBNF, edge cases, conformance vectors, then code).
  Use when changing TAUT grammar, canonical serialization rules, recovery semantics, or adding conformance test vectors under spec/ or docs/adr/.
  Do not use for bug fixes that already conform to the existing spec or for release version bumps.
---

# Spec-First Syntax & Semantics Change

## Goal
Update TAUT's authoritative English specification (`docs/adr/`, `spec/grammar.ebnf`, `spec/taut.gbnf`, `spec/EDGE_CASES.md`, `spec/conformance/`) before modifying `@taut-format/core`, preserving all six TAUT engineering invariants.

## Prerequisites
- Read `docs/adr/README.md` and a recent ADR such as `docs/adr/0007-hybrid-table-tail-subsections.md`.
- Read `spec/grammar.ebnf`, `spec/taut.gbnf`, `spec/EDGE_CASES.md`, and `spec/conformance/README.md`.
- Confirm maintainer alignment (via issue/discussion) before altering syntax, canonical form, or frozen v1.x public APIs.

## Workflow
1. **Author or update ADR (`docs/adr/NNNN-*.md`):** Document motivation, 1-byte LL(1) dispatch analysis, GBNF impact, JSON 1:1 round-trip proof, and 1-line Git diff examples in English, and index it in `docs/adr/README.md`.
2. **Update formal grammars (`spec/grammar.ebnf`, `spec/taut.gbnf`):** Keep the grammar pure indentation-free CFG with 1-byte lookahead dispatch and zero backtracking.
3. **Document edge cases & add vectors (`spec/EDGE_CASES.md`, `spec/conformance/`):** Add minimal positive, invalid, roundtrip, layer2, or truncation test vectors under `spec/conformance/{valid,invalid,roundtrip,layer2,truncation}/`.
4. **Implement in reference core (`packages/core/src/`):** Update `parser.ts`, `serializer.ts`, `recovery.ts`, or `patch.ts` keeping `@taut-format/core` zero-dependency and runtime-agnostic (no Node/DOM-only APIs).
5. **Propagate to polyglot packages & editors:** Follow the `sync-polyglot-implementations` skill to bring Python, Rust, Go, Swift, and `editors/tree-sitter-taut` to 100% conformance.

## Constraints
- Never modify parser/serializer behavior before updating the ADR, EBNF/GBNF, and conformance vectors.
- Never introduce comments into core syntax, indentation sensitivity, or backtracking regexes (ReDoS risk).
- Keep `spec/` and `docs/adr/` strictly in English.

## Verification Checklist
- [ ] Matching ADR, `spec/grammar.ebnf`, `spec/taut.gbnf`, `spec/EDGE_CASES.md`, and `spec/conformance/` vectors are updated.
- [ ] `pnpm typecheck && pnpm build && pnpm test` pass in full (unit, conformance, GBNF, fuzz).
- [ ] All affected polyglot suites and `editors/tree-sitter-taut` pass (see `sync-polyglot-implementations`).
- [ ] `skills/taut-format/SKILL.md` updated if public syntax examples or SDK/CLI behavior changed.
