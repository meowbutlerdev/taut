# TAUT Edge Cases Specification (v1.0 & v1.1)

This document specifies the normative behavior of conforming TAUT (v1.0 & v1.1) parsers, serializers, and streaming recovery engines across edge cases.

---

## 1. Root-Level Non-Object Values & Empty Containers

JSON permits any of the 6 types at the document root.

| JSON Input | Canonical TAUT v1.0 Output |
| :--- | :--- |
| `null` | `@= null\n@.\n` |
| `true` | `@= true\n@.\n` |
| `42` | `@= 42\n@.\n` |
| `""` | `@= ""\n@.\n` |
| `"hello"` | `@= hello\n@.\n` |
| `"a\nb"` | `@= \|\n\|a\n\|b\n@.\n` |
| `{}` | `@= {}\n@.\n` |
| `[]` | `@= []\n@.\n` |
| `[1, 2, 3]` | `@= [1 2 3]\n@.\n` |
| `[{"id": 1}, {"id": 2}]` | `@[id]\n1\n2\n@.\n` |

- **Empty Root Object `{}` vs. Non-Empty Root Object:** Canonical Emitter emits `@= {}\n@.\n` for `{}`. A parser accepting a document containing only `@.\n` (with no `@=` and no keys/sections) MUST parse it as `{}`.
- **Empty Nested Objects/Arrays:** Canonical Emitter emits `meta {}` and `tags []` inline rather than opening an empty `@meta` section header. A parser encountering an empty `@meta\n` section (zero `kv_line`s before the next `@` or `@.`) MUST create `meta: {}`.

---

## 2. Norway Problem & Unquoted String Boundaries

Bare strings in value position MUST start with `[A-Za-z_]` and contain only `[A-Za-z0-9_./:-]`.

| JSON String | Canonical TAUT | Reason |
| :--- | :--- | :--- |
| `"true"` | `"true"` | Reserved boolean keyword |
| `"false"` | `"false"` | Reserved boolean keyword |
| `"null"` | `"null"` | Reserved null keyword |
| `"~"` | `"~"` | Absent-key / delete sigil |
| `"NO"` | `NO` | Safe bare string (never coerced to `false`) |
| `"yes"` | `yes` | Safe bare string (never coerced to `true`) |
| `"007"` | `"007"` | Starts with digit |
| `"1.3"` | `"1.3"` | Starts with digit |
| `"2026-12-10"` | `"2026-12-10"` | Starts with digit |
| `"-1"` | `"-1"` | Starts with `-` |
| `".env"` | `".env"` | Starts with `.` |
| `"$a9f2"` | `"$a9f2"` | Starts with `$` alias sigil |
| `"&ref:1"` | `"&ref:1"` | Starts with `&` blob sigil |
| `"@admin"` | `"@admin"` | Starts with `@` section sigil |
| `"|pipe"` | `"|pipe"` | Starts with `|` multiline sigil |
| `"hello world"` | `"hello world"` | Contains whitespace |
| `"a[0]"` | `"a[0]"` | Contains `[` / `]` delimiter |
| `"T"` | `T` | Safe bare string (`true`/`false` are full keywords) |

---

## 3. Numbers & Special Floating-Point Values

- **`-0` Normalization:** Per RFC 8259 / JSON roundtrip rules, `-0` serializes as `0` and parses as `0`.
- **`NaN`, `Infinity`, `-Infinity`:** Strictly rejected by both parser (as numbers; bare `NaN`/`Infinity` parse as strings `"NaN"`/`"Infinity"`, never numeric floats) and serializer (`stringify` MUST throw a `TypeError`).
- **Leading Zeros & Leading Plus:** `01`, `+1`, `.5`, `1.` are invalid JSON numbers and MUST be rejected by the parser.

---

## 4. Keys, Path Segments, and Duplicate Keys

- **Bare Key Rule:** `[A-Za-z_][A-Za-z0-9_-]*`.
- **Quoted Path Segments:** Any key containing `.`, whitespace, `:`, `!`, `?`, quotes, or starting with a digit or sigil MUST be quoted in paths and table headers:
  - `@"api.v2".tls` → `{"api.v2": {"tls": {...}}}`
  - `@users[id "first name":s]` → key `"first name"`
- **Key Starting with `~` in Patch Mode:** A real JSON key `"~temp"` is quoted (`"~temp" 1`), whereas deleting key `temp` is `~temp`, and deleting key `"~temp"` is `~"~temp"`.
- **Duplicate Keys (Core Full Mode):**
  - Duplicate keys within the same object, duplicate column names in a table header, or conflicting path redefinitions (e.g., defining `a 1` and then `@a.b`) MUST throw a parse error in Core Full Mode.
  - Re-opening an object section to add disjoint sub-keys is invalid in Canonical Form; parsers SHOULD reject duplicate `@path` headers in Core Full Mode (allowed only in `%mode patch`).

---

## 5. Hash-Based Value Interning (`$hash`)

- **Algorithm:** FNV-1a 64-bit (`offset = 0xcbf29ce484222325n`, `prime = 0x100000001b3n`) computed over UTF-8 bytes of the string, formatted as a 13-character zero-padded lowercase Base36 string (`hash.toString(36).padStart(13, "0")`), taking `slice(1, 5)` for **4 uniformly distributed Base36 characters** (`[0-9a-z]{4}`).
- **Collision Extension:** If two distinct interned strings in the same document share the same `slice(1, 5)` prefix, both colliding entries deterministically extend to `slice(1, 6)` (and `slice(1, 7)` if still colliding).
- **Define-Before-Use:**
  - All `$hash "..."` definitions MUST appear in the top dictionary block before the document body.
  - Referencing an undefined `$hash` MUST fail with a parse error.
  - Duplicate `$hash` definitions MUST fail with a parse error.
- **Cell 0 Disambiguation:** Inside a `@table[...]` section, a line starting with `$k9x2` is unambiguously cell 0 of a table row (never a dictionary definition, because the dictionary block ends once the body begins).
- **Literal Strings Starting with `$`:** Always quoted (`"$k9x2"`), never resolved as an alias.

---

## 6. Lossless `|` Multiline Strings

- **Exact Line Joining:** All `|` lines are joined with `\n` (LF).
  - `"a\nb"` ↔ `key |\n|a\n|b\n`
  - `"a\nb\n"` ↔ `key |\n|a\n|b\n|\n`
  - `"\n"` ↔ `key |\n|\n|\n`
- **No Escaping:** Characters `"`, `\`, `@`, `$`, `~`, `|` inside a `|` line are 100% literal.
- **Fallback to Quoted String:** Strings containing `\r` (U+000D) or ASCII control characters (`U+0000`–`U+0008`, `U+000B`–`U+001F`) MUST serialize as RFC 8259 single-line quoted strings to guarantee lossless roundtrip.
- **Zero-Line Multiline:** `key |\n` followed immediately by a non-`|` line is a syntax error (a multiline block MUST contain at least one `|` line).

---

## 7. Tables, Absent Keys (`~`), Type Hints, `@path[]` Cursors, and v1.1 Hybrid Tables

- **Absent (`~`) vs. `null`:**
  - Row `1 ~ null` for `@users[id name bio]` parses as `{"id": 1, "bio": null}` (`name` key is absent, `bio` key is present with `null`).
- **Cell Count Mismatch:** A table row with fewer or more cells than declared in the table header is a syntax error (in streaming recovery, the malformed trailing row is discarded and `truncated: true` is returned if EOF was reached).
- **Type Hints (`col!:type?`):**
  - Valid type codes: `i` (integer: `Number.isInteger`), `n` (any finite number), `s` (string), `b` (boolean), `a` (array), `o` (object).
  - Without `?`, `null` and `~` fail type-hint validation; with `?`, both `null` and `~` are permitted.
  - Type hints NEVER alter lexical rules: `"123"` in a `:s` column MUST still be quoted; unquoted `123` in a `:s` column fails type validation.
- **Array Cursor (`@path[]`):**
  - `@orders[]` appends a new `{}` to `orders` (creating `orders: []` if absent).
  - `@orders[].items[sku qty]` binds to the **most recently appended** element of `orders`.
  - Referencing `@orders[].items` before any `@orders[]` element exists is a parse error.
- **Hybrid Table — Tail Sub-Section (`@path[.]`) & Table Append (`@path[+]`) (v1.1 / ADR-0007):**
  - **Tail Sub-Section (`@path[.]`):** Extends the **most recently parsed object element** of `path` (whether appended by a `@path[cols]` table row or `@path[]`) with additional keys or nested sub-sections (`@path[.].meta`, `@path[.].tags[id]`). Also valid at root (`@[.]`, `@[.].child`).
  - **Table Append (`@path[+]`):** Resumes the previously declared column schema of `path` to append subsequent tabular rows without repeating the column header. Also valid at root (`@[+]`) and inside nested cursors (`@orders[].items[+]`).
  - **Invalid Context Errors:**
    - Emitting `@path[+]` before any `@path[cols]` header has registered a schema on that array instance MUST fail with a parse error.
    - Emitting `@path[.]` when `path` does not exist, is empty, or its last element is not an object MUST fail with a parse error.
    - Re-declaring a key inside `@path[.]` that was already set (non-`~`) in the preceding table row MUST fail with a duplicate-key error in Core Full Mode.
  - **Streaming Recovery:** If truncation occurs mid-tail-section (`@path[.]`) or mid-row after `@path[+]`, `recover()` and `TautStreamParser` discard only the incomplete trailing line/row and return `truncated: true` with all prior committed rows intact.

---

## 8. Streaming Truncation & `@.` EOF Sentinel

- **Clean Termination:** A document is complete (`truncated: false`) **if and only if** the `@.` sentinel line is parsed.
- **Newline Cutoff:** A stream ending cleanly on `\n` without `@.` (e.g., after row 49 of 50) MUST return `truncated: true` alongside all 49 recovered rows.
- **Mid-Line Cutoff:** A stream ending mid-row, mid-string, or mid-inline-array MUST discard only the incomplete line, recover all prior committed lines/sections, and return `truncated: true` with `truncatedAt` byte offset and active section path.
- **Trailing Newline After `@.`:** Canonical Emitter emits `@.\n`. Parsers MUST accept `@.` immediately followed by EOF (no trailing LF) as `truncated: false`.

---

## 9. Layer 2 Boundary (`%` Envelope, `%mode patch`, `&` Blob)

- **`parseCore()` (Strict JSON-Only):**
  - Ignores/strips `%` Envelope headers (or rejects `%mode patch`).
  - Rejects `&` blob references and `~key` / `@path ~` patch deletions.
- **`parse()` (Full Layer 2):**
  - Returns `{ data, meta, truncated, warnings }` (while `recover()` returns `{ value, meta, truncated, truncatedAt, activeSection, error }`).
  - `%count path=N` mismatch against parsed length sets a diagnostic warning / count-mismatch flag even if `@.` was omitted or truncated.
  - `&scheme:id;k=v` parses to `{ kind: "blob_ref", scheme, id, params }`.
