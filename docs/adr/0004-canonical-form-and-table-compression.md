# ADR-0004: Two-Tier Policy, Optional Schema/PK Table Hints, and Hash-Based Value Interning

- **Status:** Accepted
- **Date:** 2026-12-10

## Context

TAUT must maximize token efficiency and deterministic Git diffs while remaining easy for LLMs and humans to emit without strict ordering burdens:
1. **Key Ordering vs. Determinism:** Requiring LLMs to emit keys in strict alphabetical order during generation hurts reasoning fluency, yet Canonical Form must be byte-for-byte deterministic for Git diffs.
2. **Repeated Strings:** Real-world API responses, logs, and config graphs repeat long strings (URLs, paths, enums, UUID prefixes, organization names) dozens of times. Sequential alias IDs (`$0`, `$1`, `$2`) compress well but cause catastrophic index-shift Git diffs whenever a new repeated string is inserted.
3. **Table Column Types & Primary Keys:** Optional type and primary-key annotations in table headers dramatically improve agent comprehension, schema-compiled GBNF accuracy, and PK-based incremental patching—without altering the underlying JSON 6-type model.

## Decision

### 1. Two-Tier Policy (Permissive-Order Parser + Strict Canonical Emitter)
- **Parser & Generic GBNF:** Accept keys, sections, and dictionary entries in arbitrary valid order (provided `$` dictionary definitions precede payload use) and ignore optional leading horizontal whitespace per line.
- **Canonical Emitter (`stringify` / `format`):** Always emits a single deterministic Canonical Form:
  - 0-indent on every line, single space (`U+0020`) separators, single LF (`U+000A`) line endings.
  - Object keys and sibling sections sorted by UTF-8 / Unicode codepoint order.
  - Empty objects/arrays emitted inline (`{}` / `[]`) rather than empty section headers.
  - Deep compact flat objects (`1..4` primitive, non-multiline keys) whose full section path length is `>= 16` characters are emitted inline (`key {k1 v1 ...}`) to avoid repeating long `@path` headers while preserving 1-line Git diffs on shallow config sections.
  - Ends with `@.\n`.

### 2. Deterministic Hash-Based Value Interning (`$hash`)
- **Scope:** Whole-string values only (no substring/template interpolation), preserving 1-byte LL(1) parsing (`$` = alias reference) and $O(N)$ frequency analysis.
- **Define-Before-Use:** All dictionary definitions (`$k9x2 "..."`) appear in a dedicated top block (immediately after optional `%` Envelope headers and before body/sections), sorted lexicographically by hash key. Forward references are prohibited to guarantee $O(N)$ single-pass streaming.
- **Hash Algorithm:** **FNV-1a 64-bit** over the UTF-8 bytes of the string, taking the upper bits encoded as **4 lowercase Base36 characters** (`[0-9a-z]{4}`, e.g., `$k9x2`).
  - FNV-1a 64-bit is synchronous, requires zero external dependencies, and is trivially reproducible across TypeScript, Rust, Go, and Python.
  - **Collision Handling:** If two distinct interned strings within the same document share the same 4-character prefix, both colliding entries deterministically extend to 5 characters (and 6 if still colliding) from the remaining FNV-1a bits.
- **Break-Even Threshold (Canonical Emitter):** A string `s` is interned iff:
  - It is a single-line string (or does not use `|` multiline),
  - Occurrence count `freq >= 2`, and
  - `(utf8Bytes(s) - 14) * freq > (utf8Bytes(s) + 18)` (token-aware break-even: a random 4-char Base36 `$hash` reference costs ~3–4 BPE tokens, roughly equivalent to ~14 UTF-8 bytes of normal text, preventing token-negative interning on short strings).
- **Zero-Noise Git Diff:** Adding a new repeated string inserts one line into the `$` block and updates only the lines referencing it; existing hash keys never shift.

### 3. Table Compression & Optional Type / Primary-Key Hints
- **Table Eligibility (Canonical Emitter):** Homogeneous or sparse arrays of objects (`length >= 2`, or `>= 1` when explicitly hinted) where all cell values are scalars or compact inline containers (`[...]` / `{...}`).
  - Absent keys in sparse rows are encoded as `~` (strictly distinct from `null`).
  - Arrays of objects containing nested sub-tables, deep objects, or multiline strings serialize as `@path[]` array-cursor sections instead of flat tables.
- **Optional Header Hints (`col!:type?`):**
  - `!` marks a Primary Key column (supports composite PKs; used by Layer 2 `%mode patch` upsert/delete).
  - `:type` is an optional 1-character JSON-aligned type hint: `i` (integer), `n` (number), `s` (string), `b` (boolean), `a` (array), `o` (object), with optional `?` suffix indicating nullable/absent allowed.
  - **Semantic Boundary:** Type hints **never alter the JSON 6-type model** or make value lexing context-sensitive (Norway-safe quoting still applies inside `:s` columns). They serve purely as validation and schema-compiled constrained decoding hints.

## Consequences

- **Zero Index-Shift Diffs:** Hash-addressed aliases eliminate sequential renumbering noise.
- **Single-Pass Streaming:** Define-before-use dictionary placement preserves strict $O(N)$ parsing.
- **Optimal Token Efficiency:** Combines CSV-level tabular compression with cross-document repeated-string deduplication.
