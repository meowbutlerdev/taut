/**
 * Compact TAUT v1.1 reading & writing instructions for LLM system/user prompts.
 */

export const TAUT_INLINE_READ_HINT =
  "Format: TAUT v1.1 (lossless JSON: `key value`, `@path[cols]` tables, `~` absent key, `null` explicit null, `$hash` string dict, `@.` EOF).";

export const TAUT_COMPACT_READ_GUIDE = [
  "TAUT v1.1 Reading Guide (lossless 1:1 JSON representation):",
  "- Key-value lines: `key value` (0-indent, single space separator, no commas or braces).",
  "- Section headers: `@a.b` opens nested object `a.b`.",
  "- Tables: `@items[id name role]` defines columns; each following line is a space-separated row.",
  "- Absent vs null: `~` in a table cell means the key is omitted from that row; `null` is explicit JSON null.",
  "- Hybrid tables: `@items[.]` attaches nested fields to the previous row; `@items[+]` resumes the same table.",
  "- Array cursor: `@arr[]` starts a new object element inside array `arr`.",
  "- String interning: `$abcd \"long string\"` at top defines a hash dictionary; `$abcd` anywhere expands to that string.",
  "- Multiline strings: `key |` followed by `| line` rows.",
  "- Document end: `@.` marks a complete document.",
].join("\n");

export const TAUT_COMPACT_WRITE_GUIDE = [
  "Respond ONLY with valid Canonical TAUT v1.1 (no prose, no Markdown code fences):",
  "- End the document with `@.` on its own final line.",
  "- Never indent lines; separate keys/values and table cells with a single space.",
  "- Sort object keys and table columns lexicographically by UTF-8 codepoint.",
  "- Unquoted strings are allowed ONLY when they contain no whitespace/special chars (`\"`, `[`, `]`, `{`, `}`, `$`, `~`, `|`, `@`, `%`, `\\`), do NOT equal `true`/`false`/`null`, and do NOT start with a digit, `+`, `-`, or `.`.",
  "- IMPORTANT: Quote strings starting with digits (e.g. \"1.0.0\", \"0.0.0.0\") or containing spaces/colons/slashes using JSON double quotes.",
  "- Use `@path[col1 col2 ...]` for arrays of uniform/sparse objects (`~` for missing keys, `null` for explicit null).",
  "- Use `@path[.]` after a table row for nested child objects on that row, then `@path[+]` to resume rows.",
  "- Use `key |` followed by `| line` rows for multiline text.",
].join("\n");
