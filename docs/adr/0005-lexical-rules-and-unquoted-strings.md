# ADR-0005: 1-Byte LL(1) Dispatch, Safe Unquoted Strings, and Lossless `|` Multiline Text

- **Status:** Accepted
- **Date:** 2026-12-10

## Context

TAUT v1.0 must parse in a single $O(N)$ pass with 1-byte LL(1) lookahead, compile cleanly to pure CFG (GBNF), eliminate the YAML "Norway Problem" (accidental coercion of strings like `"NO"`, `"007"`, `"1.3"`, `"true"`), and support multiline code/prompts with exact 1-line Git diffs and zero escaping overhead.

## Decision

### 1. 1-Byte Line-Start Dispatch (Column 0)
After skipping optional leading horizontal whitespace (Canonical Form always emits 0-indent), the parser dispatches every line on its **first byte**:
- `%` → Layer 2 Envelope directive (valid only before `$` and body)
- `$` → Dictionary definition (`$hash "..."`, valid only in the top dictionary block; inside a table section, `$` at column 0 is unambiguously an alias value in cell 0)
- `@` → Structural directive (`@.` EOF, `@=` root value, `@[...]` root table/array, `@path...` section)
- `|` → Multiline string continuation (valid immediately after a `|` opener)
- `~` → Layer 2 patch key/row deletion (`%mode patch`), or absent cell in column 0 of a table row
- `"` or `[A-Za-z_]` → Object `key value` line (in object/cursor mode) or table row cell 0 (in table mode)
- `0-9`, `-`, `[`, `{`, `&` → Table row cell 0 (in table mode)

### 2. 1-Byte Value Dispatch & Primitive Literals
At any value position, the first byte unambiguously selects the token kind:
- `"` → RFC 8259 quoted string
- `0-9` or `-` → RFC 8259 JSON number
- `[` → Inline space-separated array (`[1 2 3]`, `[]`)
- `{` → Inline space-separated object (`{a 1 b 2}`, `{}`)
- `$` → Interned string alias reference (`$k9x2`)
- `&` → Layer 2 External Blob/Reference (`&sha256:...`)
- `|` → Multiline text opener (at end of `key |` or `@= |` line only)
- `~` → Absent key in table cells (distinct from `null`)
- `[A-Za-z_]` → Bare token scanned linearly in one pass: exact `"true"` → boolean `true`, `"false"` → boolean `false`, `"null"` → `null`; any other match → string.

**Why `true` / `false` / `null` instead of `T` / `F` / `_`:**
In modern BPE tokenizers (`o200k_base`, `cl100k_base`, Llama 3, Gemini), ` true`, ` false`, and ` null` are already **1 single token each**. Abbreviating them to `T`/`F`/`_` saves zero LLM tokens while forcing quotes around real 1-letter strings (`"T"`, `"F"`, `"_"`) and degrading non-GBNF LLM accuracy. Only `~` (absent key) uses a dedicated sigil because JSON has no keyword equivalent.

### 3. Safe Unquoted Strings & Keys (Norway-Safe)
- **Bare Key (`bare_key`):** `[A-Za-z_][A-Za-z0-9_-]*` (used for object keys, path segments, and table column names). Any key containing `.`, whitespace, `:`, `!`, `?`, quotes, or starting with digits/sigils MUST be quoted.
- **Bare Value (`bare_value`):** Starts with `[A-Za-z_]`, followed by zero or more characters in `[A-Za-z0-9_./:-]`, excluding exact `"true"`, `"false"`, `"null"`.
  - Strings starting with digits (`"007"`, `"1.3"`, `"2026-12-10"`), `+`, `-`, `.`, or any sigil (`"~foo"`, `"$100"`, `"@user"`, `"|pipe"`) are **always quoted**, completely preventing the Norway Problem.

### 4. Lossless Zig-Style `|` Multiline Strings (Core)
A multiline string opens with `|` at the end of a `key |` or `@= |` line, followed by one or more 0-indent lines each prefixed with `|`:

```taut
prompt |
|Line one with "quotes" and \backslashes\
|Line two
```

- **1-Byte LL(1) & Pure CFG:** The next line's first byte is `|` (continue) or anything else (terminate). No closing delimiter or context-sensitive heredoc tag is needed.
- **Zero Escaping:** All characters on a `|` line up to LF (`\n`) are literal.
- **Exact JSON 1:1 Roundtrip:** Lines are joined with `\n`.
  - `"a\nb"` serializes as `|a\n|b\n` (2 lines).
  - `"a\nb\n"` serializes as `|a\n|b\n|\n` (3 lines, final empty `|`).
  - Strings containing `\r` or ASCII control characters (`\x00`–`\x08`, `\x0b`–`\x1f`) fall back to single-line RFC 8259 quoted strings.

## Consequences

- **Zero Backtracking:** Both line-level and value-level parsing execute in strict $O(N)$ linear time.
- **Exact 1-Line Diffs for Code & Prompts:** Editing one line inside a 200-line multiline prompt modifies exactly one line in Git diff.
- **Zero Type Coercion Bugs:** Numeric-looking, date-like, and boolean-like strings roundtrip losslessly.
