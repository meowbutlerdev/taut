# ADR-0007: Hybrid Table + Tail Sub-Sections (`@path[+]` & `@path[.]`) for TAUT v1.1

- **Status:** Accepted (v1.1)
- **Date:** 2026-12-11
- **Supersedes / Extends:** Extends ADR-0002 (Unified Section Syntax) and ADR-0004 (Table Compression)

## Context

In TAUT `v1.0` (`%v 1`), an array of objects is eligible for tabular compression (`@path[cols]`) **only** when every field across all rows is a scalar or compact inline container (`[...]` / `{...}`). Whenever objects in an array also contain nested sub-objects, nested sub-tables, or `|` multiline strings—a dominant pattern in real-world REST/GraphQL/event payloads such as Twitter API `statuses[]` or GitHub `events[]`—the Canonical Emitter must fall back to `@path[]` array-cursor sections.

This fallback repeats every common scalar key name (`id`, `created_at`, `type`, `lang`, `public`, etc.) on every element, reducing TAUT's token advantage over minified JSON on real-world nested API arrays (`-2.5%` across the 4 real-world fixtures vs. `-44.7%` across the 8 synthetic workloads).

Design constraints for any `v1.1` extension:
1. **Strict 1-byte LL(1) dispatch & pure CFG:** Must preserve indentation-free GBNF compatibility (`llama.cpp`, `xgrammar`, `Outlines`) with 0 ambiguities and 0 left-recursion.
2. **Zero-Noise Git Diffs:** Must NOT introduce numeric array indices (`@statuses[0].user`), which cause cascading index-shift diffs on prepend/delete.
3. **Single-Pass Streaming (`TautStreamParser`):** Each element's nested sub-sections must immediately follow its row so complete records can be emitted incrementally with deterministic `@.` truncation recovery.
4. **100% Backward Compatibility with `%v 1`:** Every valid `v1.0` document must remain identically valid under `v1.1` with zero semantic changes.

## Decision

TAUT `v1.1` introduces **Hybrid Table + Tail Sub-Sections** via two additive, 1-byte LL(1) bracket directives on table paths: **`@path[+]`** (Table Row Resume) and **`@path[.]`** (Current-Row Extension).

### 1. Syntax & 1-Byte LL(1) Dispatch After `@path[`

After reading `@path[` (or root `@[`), the parser dispatches on the very next byte:

| Next Byte | Syntax | Version | Semantics |
| :--- | :--- | :---: | :--- |
| `]` | `@path[]` | `v1.0` | Append a new `{}` to array `path` and enter `object` mode. |
| `+` | `@path[+]` | `v1.1` | Resume `table` mode for the existing array `path` using its previously declared column schema, appending subsequent `table_row`s. |
| `.` | `@path[.]` | `v1.1` | Reopen the **most recently appended** object element of array `path` in `object` mode to attach rare sparse scalar keys or `|` multiline strings. |
| `A-Z` / `a-z` / `_` / `"` | `@path[col ...]` | `v1.0` | Declare table schema for `path` and enter `table` mode. |

Existing `v1.0` cursor sub-sections (`@path[].sub`, `@path[].sub[cols]`) already resolve `path[]` to the last appended element (`arr[arr.length - 1]`) and therefore attach nested sub-objects or sub-tables directly to the most recently parsed table row without any new syntax.

### 2. Illustrative Example

```taut
%v 1.1
$a1b2 "https://api.github.com/repos/example/repo"

@events[id type public created_at]
"41001" PushEvent true "2026-12-10T10:00:00Z"
@events[].actor
id 101
login alice
@events[].repo
name example/repo
url $a1b2
@events[+]
"41002" WatchEvent true "2026-12-10T10:01:00Z"
@events[].actor
id 202
login bob
@events[.]
note |
|Multiline annotation attached directly
|to row 41002 without breaking table mode.
@events[+]
"41003" ForkEvent true "2026-12-10T10:02:00Z"
@.
```

- Consecutive rows with no sub-sections (or trailing rows) require **zero** `@events[+]` lines between them.
- Nested hybrid tables inside array cursors (e.g., `@orders[].items[sku qty]` → `@orders[].items[].meta` → `@orders[].items[+]`) are supported by keying active table schemas by the target `TautArray` instance (`WeakMap<TautArray, TautColumnDef[]>`).

### 3. Semantic & Validation Rules

1. **Table Resume (`@path[+]`):**
   - Valid only if the target `TautArray` at `path` was previously opened by `@path[cols]` in the same document. Otherwise, the parser throws `EMPTY_CURSOR_TARGET` (or `INVALID_TABLE_RESUME`).
   - Enforces the exact same column count and optional `:type?` hints as the original `@path[cols]` header.
   - Re-declaring `@path[cols]` with a column list on an already-created array remains a `PATH_CONFLICT` error.
2. **Current-Row Extension (`@path[.]`):**
   - Valid only if the target `TautArray` at `path` is non-empty and its last element is an object. Otherwise throws `EMPTY_CURSOR_TARGET` / `PATH_CONFLICT`.
   - Duplicate keys already populated by the table row (non-`~`) MUST throw `DUPLICATE_KEY`. Keys marked `~` (absent) in the table row or omitted from the table header may be set once.
3. **Version Envelope (`%v`):**
   - Documents using `@path[+]` or `@path[.]` emit `%v 1.1` in Canonical Form.
   - Documents that do not emit `[+]` or `[.]` remain `%v 1` (100% compatible with `v1.0` parsers).
4. **Canonical Emitter Eligibility Heuristic (Draft):**
   - An array of objects (`length >= 2`) containing nested sub-objects, sub-tables, or multiline fields uses Hybrid Table mode when:
     - At least `>= 3` scalar/inline-eligible keys appear in `>= 50%` of elements, AND
     - Estimated token savings of hoisting those columns into `@path[cols]` outweigh the `@path[+]` resume header overhead (`cols_saved_tokens > resume_headers * 4`).
   - Otherwise, the emitter falls back to standard `v1.0` `@path[]` sections.

### 4. Grammar Delta (EBNF & GBNF)

In `spec/grammar.ebnf`:
```ebnf
root_table_resume = "[+]" , [ hws ] , nl , { [ hws ] , ( table_row | patch_del_row | blank_line ) } ;
root_curr_ext     = "[.]" , [ hws ] , nl , { [ hws ] , ( kv_line | patch_del_key | blank_line ) } ;

path_section      = path , ( table_hdr , { [ hws ] , ( table_row | patch_del_row | blank_line ) }
                           | "[+]" , [ hws ] , nl , { [ hws ] , ( table_row | patch_del_row | blank_line ) }
                           | "[.]" , [ hws ] , nl , { [ hws ] , ( kv_line | patch_del_key | blank_line ) }
                           | hws , "~" , [ hws ] , nl
                           | [ hws ] , nl , { [ hws ] , ( kv_line | patch_del_key | blank_line ) } ) ;
```

In `spec/taut.gbnf`:
```gbnf
section      ::= "@" (root-table | root-cursor | root-resume | root-curr | path-section)
root-resume  ::= "[+]\n" table-row*
root-curr    ::= "[.]\n" kv-line*
path-section ::= path (table-hdr table-row* | "[+]\n" table-row* | "[.]\n" kv-line* | " ~\n" | "\n" kv-line*)
```

### 5. Explicit Non-Goals

- **Relative Path Headers (`@.actor`):** Explicitly rejected. Conflicts with `@.` EOF sentinel in 1-byte lookahead and removes self-contained section paths needed for context-free Git diff hunks.
- **Deep Map-of-Maps (e.g., OpenAPI `paths."/pet".post...`):** Hybrid tables optimize *arrays of objects*. Deep non-array key maps remain outside the scope of ADR-0007.

## Consequences

- **Positive:** Unlocks tabular key elimination on real-world nested API arrays (Twitter, GitHub Events, Kubernetes lists, telemetry batches) while preserving `O(N)` single-pass streaming, 1-byte LL(1) GBNF parsing, and Zero-Noise Git Diffs.
- **Trade-offs:** Adds 2 bracket forms (`[+]` and `[.]`) to the `v1.1` parser and GBNF grammar (+2 rules), and requires `%v 1.1` parsers for documents that utilize hybrid tables.
