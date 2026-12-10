# ADR-0003: Zero Comments in Core Format

- **Status:** Accepted
- **Date:** 2026-12-10

## Context

Human-authored configuration formats (YAML, TOML, JSONC) support inline comments (`#`, `//`, `;`). In an AI-first data interchange format, comments introduce three major defects:
1. **Lossy JSON Roundtrip:** Comments have no representation in JSON and are silently dropped on `TAUT -> JSON -> TAUT`.
2. **Token & Grammar Overhead:** Comment rules complicate GBNF constrained decoding grammars and waste LLM output tokens on non-semantic chatter.
3. **Sigil Ambiguity:** Using `;` or `#` as control tokens risks LLMs hallucinating comments when generating without strict GBNF masking.

## Decision

TAUT v1.0 **strictly prohibits comments** in both Core and Layer 2.
- No `#`, `//`, `/* */`, or `;` comment syntax exists anywhere in the grammar.
- Structured, machine-readable document metadata belongs exclusively in Layer 2 `%` Envelope directives (e.g., `%schema`, `%src`), not free-form comments.
- As an intentional safeguard, `;` is **not** used as the EOF sentinel; `@.` is used instead (ADR-0001) to eliminate any risk of LLMs emitting `; comment` lines that would prematurely terminate a stream.

## Consequences

- **100% Roundtrip Fidelity:** Every non-whitespace byte in a Core document carries semantic JSON data or deterministic framing.
- **Minimal GBNF State Space:** Constrained decoding grammars remain compact with zero comment-skipping states.
- **Zero Hallucinated Chatter:** LLMs are structurally prevented from injecting explanatory comments into data payloads.
