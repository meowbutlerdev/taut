# Architecture Decision Records (ADRs)

All foundational design decisions for the **TAUT** specification (`v1.0` & `v1.1`) are documented here prior to implementation.

| ADR | Title | Status |
| :--- | :--- | :--- |
| [ADR-0001](0001-surface-syntax-and-delimiters.md) | Closing-Brace-Free Path Sections, Tabular Headers, Array Cursors, and `@.` EOF Sentinel | Accepted |
| [ADR-0002](0002-core-data-model.md) | Two-Layer Architecture: Strict JSON 6-Type Core vs. Envelope, Patch & Blob Extensions | Accepted |
| [ADR-0003](0003-comment-policy.md) | Zero Comments in Core Format | Accepted |
| [ADR-0004](0004-canonical-form-and-table-compression.md) | Two-Tier Policy, Optional Schema/PK Table Hints, and Hash-Based Value Interning | Accepted |
| [ADR-0005](0005-lexical-rules-and-unquoted-strings.md) | 1-Byte LL(1) Dispatch, Safe Unquoted Strings, and Lossless `\|` Multiline Text | Accepted |
| [ADR-0006](0006-streaming-recovery-and-incremental-patch.md) | Heuristic-Free Streaming Truncation Recovery and Native Incremental Patch Mode | Accepted |
| [ADR-0007](0007-hybrid-table-tail-subsections.md) | Hybrid Table + Tail Sub-Sections (`@path[+]` & `@path[.]`) for TAUT v1.1 | Accepted (v1.1) |
| [ADR-0008](0008-schema-compiled-gbnf.md) | Schema-Compiled GBNF Generator (`@taut-format/schema-gbnf`) | Accepted |
| [ADR-0009](0009-mcp-context-compression.md) | Zero-Dependency MCP Context Compression Server & Middleware (`@taut-format/mcp`) | Accepted |
| [ADR-0010](0010-ai-sdk-adapter.md) | Framework-Agnostic AI / LLM Adapter Package (`@taut-format/ai`) | Accepted |
| [ADR-0011](0011-ide-extension-architecture.md) | IDE Extension Architecture (VS Code / Cursor MVP & Shared Language Services) | Accepted |
| [ADR-0012](0012-universal-lsp-and-zed-extension.md) | Universal Language Server (`@taut-format/lsp`) & Zed Extension Architecture | Accepted |
