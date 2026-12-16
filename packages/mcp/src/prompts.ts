import type { McpPromptDefinition, McpPromptGetResult } from "./protocol.js";

export const MCP_PROMPTS: readonly McpPromptDefinition[] = [
  {
    name: "taut_read_guide",
    description:
      "Compact (~150-token) reference guide teaching an LLM how to accurately read TAUT v1.1 documents.",
  },
  {
    name: "taut_write_guide",
    description:
      "Compact (~220-token) reference guide teaching an LLM how to emit valid Canonical TAUT v1.1 documents.",
  },
];

const READ_GUIDE_TEXT = [
  "TAUT v1.1 Reading Guide (lossless 1:1 JSON representation):",
  "- Key-value lines: `key value` (0-indent, single space separator, no commas or braces).",
  "- Section headers: `@a.b` opens nested object `a.b`.",
  "- Tables: `@items[id name role]` defines columns; each following line is a space-separated row.",
  "- Absent vs null: `~` in a table cell means the key is omitted from that row object; `null` is explicit JSON null.",
  "- Hybrid tables: `@items[.]` attaches nested fields to the previous row; `@items[+]` resumes the same table.",
  "- Array cursor: `@arr[]` starts a new object element inside array `arr`.",
  "- String interning: `$abcd \"long string\"` at top defines a hash dictionary; `$abcd` anywhere expands to that string.",
  "- Multiline strings: `key |` followed by `| line` rows.",
  "- Document end: `@.` marks a complete document; if missing, the output was truncated.",
].join("\n");

const WRITE_GUIDE_TEXT = [
  "TAUT v1.1 Writing Guide (Canonical Form):",
  "- Always end the document with `@.` on its own final line.",
  "- Never indent lines; separate keys/values and table cells with a single space.",
  "- Sort object keys and table columns lexicographically by UTF-8 codepoint.",
  "- Unquoted strings are allowed ONLY when they contain no whitespace/special chars (`\"`, `[`, `]`, `{`, `}`, `$`, `~`, `|`, `@`, `%`, `\\`), do NOT equal `true`/`false`/`null`, and do NOT start with a digit, `+`, `-`, or `.`.",
  "- IMPORTANT: Quote strings that start with digits (e.g. \"1.0.0\", \"0.0.0.0\", \"2026-01-01\" if unsure, or any string with spaces/colons/slashes/quotes) using JSON double quotes.",
  "- Use `@path[col1 col2 ...]` for arrays of uniform/sparse objects (`~` for missing keys, `null` for explicit null).",
  "- Use `@path[.]` after a table row for nested child objects on that row, then `@path[+]` to resume table rows.",
  "- Use `key |` followed by `| line` lines for multiline text.",
].join("\n");

export function getPromptResult(name: string): McpPromptGetResult | null {
  if (name === "taut_read_guide") {
    return {
      description: "Compact TAUT v1.1 reading guide",
      messages: [
        {
          role: "user",
          content: {
            type: "text",
            text: READ_GUIDE_TEXT,
          },
        },
      ],
    };
  }
  if (name === "taut_write_guide") {
    return {
      description: "Compact TAUT v1.1 writing guide",
      messages: [
        {
          role: "user",
          content: {
            type: "text",
            text: WRITE_GUIDE_TEXT,
          },
        },
      ],
    };
  }
  return null;
}
