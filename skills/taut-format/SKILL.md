---
name: taut-format
description: >
  Integration and usage cheatsheet for TAUT (.taut, Spec v1.1 / v1.9+).
  Use when installing, configuring, calling SDK APIs (@taut-format/core, @taut-format/ai, @taut-format/schema-gbnf, Python, Rust, Go, Swift), configuring @taut-format/mcp, or running `taut` CLI commands,
  or debugging `.taut` parsing, `@.` truncation recovery, `~` vs. `null`, or GBNF issues.
  Do not use for modifying the TAUT monorepo specification or internal polyglot source code (use AGENTS.md and .agents/skills/ instead).
---

# TAUT Format Cheatsheet (Spec v1.1 / v1.9+)

## Install & Prerequisites
- **Runtime:** Node.js 20+ (TypeScript/JS), Python 3.10+, Rust, Go 1.22+, or Swift 5.9+.
- **Install:** `npm install @taut-format/core` (optional: `@taut-format/cli`, `@taut-format/ai`, `@taut-format/schema-gbnf`, `@taut-format/mcp`) · Python `pip install taut-format` · Rust `cargo add taut-format`.
- **Required Env / Config:** None for core SDK/CLI. For MCP clients (`mcp.json`), register `"command": "npx", "args": ["-y", "@taut-format/mcp"]`.

## Quick Start (Golden Path)
Use this minimal canonical pattern as the default starting point:

```ts
import { applyPatch, parseCore, recover, stringify } from "@taut-format/core";

const taut = stringify({ users: [{ id: 1, name: "Alice" }, { id: 2, name: "Bob" }] });
const data = parseCore(taut);                       // Lossless Layer 1 JSON 1:1 round-trip
const rec = recover("@users[id name]\n1 Alice\n");  // Heuristic-free truncation recovery
const next = applyPatch(data, "%v 1\n%mode patch\n@users[id!:i name:s]\n2 Bobby\n@.\n");
```

## Core API / Command Reference
Focus on the 80% most-used entry points:

| Symbol / Command | Purpose | Key Options / Notes |
| :--- | :--- | :--- |
| `stringify(value, opts?)` | Serializes JSON data to Canonical TAUT | Pass `{ intern: false }` when small-model read accuracy matters more than max `$hash` compression |
| `parseCore(text)` / `parse(text)` | Parses TAUT to JSON values | `parseCore` enforces strict Layer 1 JSON 1:1; `parse` supports Layer 2 headers |
| `recover(text)` / `TautStreamParser` | Deterministic streaming & truncation recovery | Returns prior committed records with `truncated: true` if `@.` EOF sentinel is missing |
| `applyPatch(base, patchTaut)` | Applies Layer 2 `%mode patch` delta | Supports `~key`, `@path ~`, and PK table upsert/delete (`~<pk>`) |
| `taut encode / decode` | Converts between JSON/JSONL and `.taut` | `taut encode data.json -o data.taut`, `taut decode data.taut --pretty` |
| `taut format / validate` | Formats to Canonical Form or validates Spec v1.1 | Use `--check` / `--quiet` in CI |
| `taut gbnf / stats / recover / patch` | Compiles JSON Schema → GBNF, checks tokens, recovers, patches | `taut gbnf schema.json -o schema.gbnf` |

## Common Recipes
- **Core `.taut` Syntax (Spec v1.1):** Flat 0-indent sections (`@http.tls`), compact tables (`@users[id!:i name:s dept:s?]`), Hybrid Tables (`@path[.]` Tail Sub-Section, `@path[+]` Table Append), array append cursor (`@orders[]`), `$hash` value interning, `|` zero-escape multiline strings, and `@.` EOF sentinel.
- **LLM & Streaming Pipelines (`@taut-format/ai`):** Use `toPromptContext(rows, { minBytes: 256, minSavingsPct: 10 })` to auto-skip small payloads, `createStructuredOutputSpec(schema)` for validated outputs, and `decodeTautStream` for incremental chunks.
- **MCP Server (`@taut-format/mcp`):** Run `npx -y @taut-format/mcp` in Cursor, Claude Desktop, or Cline for built-in TAUT compression, recovery, patching, validation, and Schema → GBNF tools.

## Pitfalls & Anti-Patterns (Read Before Writing Code)
- **Do NOT** add comments (`#`, `//`) inside `.taut` documents — **Use** Layer 2 `%` metadata headers or keep pure JSON 6-type data, because comments are excluded from core syntax.
- **Do NOT** confuse `~` with `null` in table rows — **Use** `~` for an absent key (omitted property) and `null` for an explicit JSON `null`.
- **Do NOT** omit `@.` at the end of complete `.taut` documents — **Use** `@.` as the mandatory EOF sentinel so `recover()` and streaming parsers distinguish clean EOF from truncation.
- **Gotcha:** `$hash` interning maximizes compression, but can reduce read accuracy on small LLMs—pass `stringify(data, { intern: false })` when feeding `.taut` into lightweight models for reading.

## Verify Integration
Run this to confirm installation and configuration work:

```bash
npx @taut-format/cli encode <(echo '{"ok":true}') | npx @taut-format/cli validate
```
