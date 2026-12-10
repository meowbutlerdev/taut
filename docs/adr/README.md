# Architecture Decision Records (ADRs)

All foundational design decisions for the **TAUT v1.0** specification are documented here prior to implementation.

| ADR | Title | Status |
| :--- | :--- | :--- |
| [ADR-0001](0001-surface-syntax-and-delimiters.md) | Closing-Brace-Free Path Sections, Tabular Headers, Array Cursors, and `@.` EOF Sentinel | Accepted |
| [ADR-0002](0002-core-data-model.md) | Two-Layer Architecture: Strict JSON 6-Type Core vs. Envelope, Patch & Blob Extensions | Accepted |
| [ADR-0003](0003-comment-policy.md) | Zero Comments in Core Format | Accepted |
| [ADR-0004](0004-canonical-form-and-table-compression.md) | Two-Tier Policy, Optional Schema/PK Table Hints, and Hash-Based Value Interning | Accepted |
| [ADR-0005](0005-lexical-rules-and-unquoted-strings.md) | 1-Byte LL(1) Dispatch, Safe Unquoted Strings, and Lossless `\|` Multiline Text | Accepted |
| [ADR-0006](0006-streaming-recovery-and-incremental-patch.md) | Heuristic-Free Streaming Truncation Recovery and Native Incremental Patch Mode | Accepted |
