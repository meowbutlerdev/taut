# ADR-0006: Heuristic-Free Streaming Truncation Recovery and Native Incremental Patch Mode

- **Status:** Accepted
- **Date:** 2026-12-10

## Context

AI agents operate over token streams that can terminate mid-output (`max_tokens`, network timeout, rate limits) and frequently update small portions of large state documents.
1. **The Newline Truncation Blind Spot:** In line-oriented formats without an explicit end marker, a stream cut off immediately after `\n` between row 49 and row 50 appears syntactically valid, forcing fragile heuristics to guess whether output was truncated.
2. **Full-Document Re-Emission Waste:** Re-generating a 500-line document to change two fields wastes output tokens, increases latency, and raises hallucination risk. External patch formats (such as RFC 6902 JSON Patch) introduce a second mental model and fragile numeric array indices.

## Decision

### 1. Heuristic-Free Deterministic Streaming Truncation Recovery
- **Explicit EOF Sentinel (`@.`):** A stream is considered **complete (`truncated: false`)** if and only if the `@.` terminator line is parsed cleanly. Any EOF prior to `@.`—including immediately after a valid newline—deterministically sets `truncated: true`.
- **Line-Atomic Streaming Commits:**
  - Every complete line (`kv_line`, `table_row`, `dict_entry`, `|` multiline line) commits atomically to the in-progress AST / record stream upon encountering `\n`.
  - If truncation occurs mid-line (unterminated string, incomplete table row with fewer than `N` cells, incomplete inline `[...]`/`{}`), the incomplete line is discarded cleanly without corrupting previously committed records.
  - If truncation occurs mid-multiline block, all complete `|` lines prior to the cutoff are deterministically recovered alongside `truncated: true` and the exact byte offset/section path where truncation occurred.
- **Optional Count Cross-Check (`%count`):** When Layer 2 `%count <path>=<int>` is present, the streaming parser can also detect count mismatches and pre-allocate buffers.

### 2. Native Incremental Patch Mode (`%mode patch`)
TAUT reuses its own path-addressed Core grammar as a native incremental patch language when `%mode patch` is declared in the Envelope:
- **Object Key Upsert:** Under `@path`, `key value` sets or overwrites `key` (shallow merge on that object; creates intermediate objects if absent).
- **Object Key Delete:** Under `@path`, `~key` deletes `key` (quoted as `~"~key"` if the target key itself starts with `~`).
- **Section / Path Delete:** `@path ~` deletes the entire target key/object/array at `path`.
- **Primary-Key Table Row Upsert:** Under `@path[pk!:type ...]` (one or more `!` PK columns), each row matches an existing row by PK equality:
  - If matched, only the columns listed in the patch table header are updated (cells with `~` delete that optional property from the matched row).
  - If unmatched, a new row object is appended.
- **Primary-Key Table Row Delete:** Inside a PK-annotated table in patch mode, `~<pk_val>` (or `~<pk1> <pk2>` for composite PKs) removes the matching row.
- **Non-PK Arrays:** Numeric-index patching is intentionally disallowed to prevent index-shift corruption; non-PK arrays are replaced atomically via their parent key or section.

## Consequences

- **0% Heuristic Truncation Detection:** Clean termination vs. truncation is mathematically decidable in every edge case.
- **Zero-Loss Partial Recovery:** All complete records emitted before a cutoff are deterministically recovered and surfaced with structured metadata (`{ value, meta, truncated, truncatedAt, activeSection, error }`).
- **Single-Language Patching:** Agents learn one syntax for both full documents and minimal incremental diffs, cutting edit token cost dramatically.
