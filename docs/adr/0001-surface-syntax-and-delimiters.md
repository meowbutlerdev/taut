# ADR-0001: Closing-Brace-Free Path Sections, Tabular Headers, Array Cursors, and `@.` EOF Sentinel

- **Status:** Accepted
- **Date:** 2026-12-10

## Context

Early prototyping revealed that a brace-delimited surface syntax (`{ ... }`, `key: value`) achieves strong compression on tabular arrays (`@[...] { ... }`), but degrades to "JSON without commas and indentation" on deeply nested non-tabular objects—retaining structural token overhead (`{`, `}`, `:`) and relying on closing braces to detect truncation.

TAUT v1.0 is redesigned from first principles around three primary pillars for AI-agent workloads:
1. **Extreme token efficiency** across both structured/sparse tables and deeply nested objects.
2. **Heuristic-free deterministic streaming recovery** even when output truncates immediately after a newline.
3. **Zero-Noise Git Diffs** with no brace, comma, indentation, or numeric-index cascade noise.

At the same time, the format must preserve three non-negotiable foundations:
- 100% lossless 1:1 JSON roundtrip,
- 1-byte LL(1) pure CFG compatibility for constrained decoding (GBNF / xgrammar / Outlines),
- Single-pass $O(N)$ linear parsing without backtracking.

## Decision

Adopt a **macro closing-brace-free flat section syntax** paired with **minimal inline containers** for micro-values and an **explicit `@.` EOF sentinel**:

1. **Path Sections (`@path`):**
   - Nested objects are introduced by 0-indent path headers (`@http.tls`) followed by space-separated `key value` lines (no `{`, `}`, `:`, or commas).
   - Segments containing `.`, whitespace, or reserved sigils are quoted (`@"api.v2".tls`).
2. **Tabular Arrays (`@path[cols]` and `@[cols]`):**
   - Homogeneous or sparse arrays of objects use header-declared columns (`@users[id!:i name:s role:s?]`) followed by newline-delimited, space-separated rows.
   - Root-level tables omit the path (`@[id name]`).
3. **Array-of-Objects Append Cursor (`@path[]` and `@[]`):**
   - When an array of objects contains nested sub-tables, deep objects, or multiline text, each element is opened with `@orders[]` (appending a new object to `orders`).
   - Nested children bind to the currently active (tail) element via `@orders[].items[sku qty]` or `@orders[].shipping`.
   - This eliminates numeric index paths (`@orders.0.items`), preventing index-shift Git diffs while remaining $O(N)$ single-pass (the parser tracks only the tail pointer).
4. **Root Scalar / Inline Value (`@= <value>`):**
   - Because JSON permits root primitives, inline arrays, and empty containers, `@= 42`, `@= [1 2 3]`, `@= {}`, `@= []`, and `@= |` represent root non-section values unambiguously.
5. **Minimal Inline Micro-Values (`[...]` and `{...}`):**
   - Space-separated, comma-free inline arrays (`[a b c]`, `[[1 2] [3 4]]`, `[]`) and inline objects (`{k 1}`, `{}`) are permitted in value positions (including table cells and heterogeneous arrays) to guarantee 100% JSON expressiveness.
6. **Explicit Stream Termination Marker (`@.`):**
   - Every valid TAUT v1.0 document terminates with a standalone `@.` line.
   - Staying within the `@` structural sigil namespace avoids confusion with `;` comment syntax in other languages while costing only 2 bytes once per document.

## Consequences

- **Zero Closing-Brace Overhead:** Eliminates `{`, `}`, `:` tokens across nested object trees and tables.
- **1-Byte LL(1) Dispatch:** Line-start `@` dispatches cleanly on the next byte (`.` EOF, `=` root value, `[` root table/array, `"` or identifier for path).
- **Zero-Noise Git Diffs:** Editing any leaf property, table row, or appended array element modifies only the affected line(s) without index cascading.
- **Deterministic Truncation Detection:** Absence of `@.` unambiguously signals truncation even if the stream stopped cleanly on a newline boundary.
