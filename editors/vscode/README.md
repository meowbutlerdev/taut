# TAUT Language Support for VS Code & Cursor

First-class editor support for **TAUT** (*Token-Aligned Unified Text*, `.taut`) — a token-efficient, LL(1) single-pass serialization format designed for AI agents, constrained decoding, and zero-noise Git diffs.

Works seamlessly in **Visual Studio Code**, **Cursor**, and **Windsurf** (via VSIX / Open VSX).

## Features

- **TAUT v1.1 Syntax Highlighting:** Full TextMate grammar covering `%` envelope directives, `$hash` interning dictionary entries, `@path` sections, `@path[cols]` tables with primary-key (`!`) and type (`:i`, `:n`, `:s`, `:b`, `:a`, `:o`, `?`) hints, v1.1 hybrid tables (`@path[+]`, `@path[.]`), array cursors (`@path[]`), absent/patch `~` tokens, `|` multiline blocks, `&scheme:id` blob references, and the `@.` EOF sentinel.
- **Real-Time Diagnostics:** Instant validation backed directly by `@taut-format/core` with exact line/column ranges, error codes, and truncation recovery hints.
- **Canonical Format on Save:** Built-in `DocumentFormattingEditProvider` powered by `@taut-format/core` `format()` (UTF-8 key sorting, 0-indent canonical form, deterministic table compression). Automatically skips formatting if the buffer has syntax errors so work-in-progress edits are never corrupted.
- **Contextual Hover, Go-to-Definition, Outline & Completions:** Powered by `@taut-format/lsp` — hover any `$hash` reference to inspect its resolved value and byte size, `Cmd/Ctrl+Click` to jump to its definition line, navigate sections/tables via Document Outline (`Cmd+Shift+O`), and autocomplete `%` directives, `@.`, and defined `$hash` keys.
- **Bidirectional `JSON ↔ TAUT` Conversion:**
  - `TAUT: Convert JSON to TAUT` — convert an active JSON document or selection into Canonical TAUT in a side tab with live token savings.
  - `TAUT: Convert TAUT to JSON` — convert an active `.taut` document or selection into formatted JSON.
- **Interactive Preview (`Cmd+Shift+V` / `Ctrl+Shift+V`):**
  - Side-panel Webview with live sync as you edit.
  - **Tables** view visualizing extracted tabular arrays (explicitly distinguishing absent `~` keys from `null`), **Tree** explorer, **JSON** output with one-click copy, **$hash Dictionary** inspector, and estimated `o200k_base` token savings vs. minified JSON.

## Settings

| Setting | Default | Description |
| :--- | :--- | :--- |
| `taut.format.intern` | `true` | Enable FNV-1a 64-bit hash-based value interning (`$hash`) when formatting or converting to TAUT. |
| `taut.diagnostics.coreOnly` | `false` | Strictly enforce Layer 1 Core JSON-only rules (flag Layer 2 envelope/patch/blob syntax). |
| `taut.diagnostics.debounceMs` | `150` | Debounce delay (ms) before re-validating a modified `.taut` buffer. |

## Installation

### From Open VSX (Cursor, Windsurf, VSCodium)

Install directly from [Open VSX](https://open-vsx.org/extension/meowbutlerdev/taut-format-vscode) by searching for **`TAUT Language Support`** (`meowbutlerdev.taut-format-vscode`) in the Extensions view, or via CLI:

```bash
# Cursor
cursor --install-extension meowbutlerdev.taut-format-vscode
```

### From GitHub Releases (`.vsix`)

Download `taut-format-vscode-*.vsix` from the latest GitHub Release on `https://github.com/meowbutlerdev/taut`, then install it via CLI or the editor UI:

```bash
# Visual Studio Code
code --install-extension taut-format-vscode-*.vsix

# Cursor
cursor --install-extension taut-format-vscode-*.vsix
```

Or open **Extensions → `...` → Install from VSIX...** and select the downloaded `.vsix` file.

### Build `.vsix` Locally

```bash
pnpm --filter taut-format-vscode package
```
