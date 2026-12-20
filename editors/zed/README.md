# TAUT Extension for Zed

First-class editor support for **TAUT** (*Token-Aligned Unified Text*, `.taut`, Spec v1.1) in [Zed](https://zed.dev), combining the native [`tree-sitter-taut`](../tree-sitter-taut) grammar with `@taut-format/lsp`.

## Features

- **Tree-sitter Syntax Highlighting, Outline & Brackets:** Powered by `tree-sitter-taut` (`highlights.scm`, `outline.scm`, `brackets.scm`) with 100% Spec v1.1 coverage (`%` directives, `$hash` interning, `@path[cols]` tables, `@path[.]` tail sub-sections, `@path[+]` table appends, `@path[]` cursors, `|` multiline blocks, `&scheme:id` blobs, `@.` EOF sentinel, and ADR-0003 zero-comment compliance).
- **Real-Time Diagnostics:** Instant validation via `@taut-format/core` with exact error ranges and `@.` truncation recovery hints.
- **Canonical Formatting (`Format` / Format on Save):** Deterministic Canonical TAUT formatting that never corrupts buffers with syntax errors.
- **Contextual Hover:** Inline `$hash` dictionary value resolution, `@path[cols]` table schema & PK/type hints, `%` envelope directives, `&scheme:id` blob references, and `@.` EOF sentinel info.
- **Document Outline & Go to Symbol:** Navigate `%` directives, `$hash` entries, `@path` sections, tables, and array cursors.
- **Go to Definition:** Jump from any `$hash` reference directly to its `$hash <value>` definition line.
- **Completions:** Context-aware completions for `%v 1`, `%mode patch`, `%count`, `@.`, and defined `$hash` keys.

## Prerequisites

Install the TAUT Language Server globally (recommended for instant startup):

```bash
npm install -g @taut-format/lsp
```

*(If `taut-lsp` is not on your `PATH`, the extension automatically falls back to `npx -y @taut-format/lsp --stdio`.)*

## Local Installation (Zed Dev Extension)

1. Ensure the Rust WASM target is installed:
   ```bash
   rustup target add wasm32-wasip1
   ```
2. Open **Zed** → **Extensions** (`Cmd+Shift+X`) → click **Install Dev Extension**.
3. Select the `editors/zed` directory from this repository.
4. Open any `.taut` file — Tree-sitter highlighting and LSP features activate automatically.

## Settings (`~/.config/zed/settings.json`)

```json
{
  "lsp": {
    "taut-lsp": {
      "initialization_options": {
        "taut": {
          "format": { "intern": true },
          "diagnostics": { "coreOnly": false }
        }
      }
    }
  }
}
```
