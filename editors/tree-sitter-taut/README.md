# tree-sitter-taut

Official [Tree-sitter](https://tree-sitter.github.io/tree-sitter/) grammar for **TAUT** (*Token-Aligned Unified Text*, `.taut`, Spec v1.1).

## Coverage (TAUT Spec v1.1)

- **Zero-Conflict Pure C Parser:** 0 LR(1) conflicts, 0 external scanners (`src/parser.c` compiles cleanly to native shared libraries and `wasm32` for Zed).
- **Layer 1 (Core):** `@=` root values, `@path` sections, quoted path segments (`@"api.v2"."rate limit"`), `@path[cols]` typed/PK/nullable tables (`id!:i role:s?`), `~` absent cells vs. `null`, `@path[]` array cursors, Spec v1.1 Hybrid Tables (`@path[.]` Tail Sub-Section & `@path[+]` Table Append), `$hash` interning dictionary & references, `|` lossless multiline blocks, RFC 8259 strings (with `\uXXXX` escapes) & numbers, inline arrays/objects, and `@.` EOF sentinel.
- **Layer 2 (Envelope / Patch / Blob):** `%` envelope directives (`%v`, `%mode`, `%count path=N`, `%schema`), `~key` / `@path ~` / `~pk` patch deletions, and `&scheme:id;k=v` external blob references.
- **ADR-0003 Compliant:** Zero comment rules.

## Development & Testing

```bash
# Regenerate src/parser.c from grammar.js
npx --yes tree-sitter-cli generate

# Run all corpus tests (test/corpus/*.txt)
npx --yes tree-sitter-cli test

# Parse a sample .taut file
npx --yes tree-sitter-cli parse path/to/file.taut
```

## Editor Queries

- `queries/highlights.scm` — Syntax highlighting captures (synced 1:1 with `editors/zed/languages/taut/highlights.scm`)
- `queries/outline.scm` — Document symbol outline (`@path`, `@path[cols]`, `$hash`, `%directive`)
- `queries/brackets.scm` — Bracket and quote pair matching
