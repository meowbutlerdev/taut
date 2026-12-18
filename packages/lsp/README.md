# `@taut-format/lsp`

Zero-dependency **Language Server Protocol (LSP 3.17)** server for **TAUT** (*Token-Aligned Unified Text*, `.taut`, Spec v1.1).

Works out of the box with **Zed**, **Neovim**, **Helix**, **Emacs (`eglot`)**, **Sublime Text**, and any LSP-compliant editor.

## Features

- **Real-Time Diagnostics (`textDocument/publishDiagnostics`):** Exact 0-based error ranges, `TautErrorCode` codes, and deterministic `@.` EOF sentinel truncation hints.
- **Canonical Document Formatting (`textDocument/formatting`):** Formats `.taut` files into Canonical Form via `@taut-format/core` (safely skips formatting when syntax errors exist).
- **Contextual Hover (`textDocument/hover`):** Resolves `$hash` interning values inline, documents `@path[cols]` table schemas & PK/type hints, `%` envelope directives, `&scheme:id` blob references, and `@.` EOF sentinels.
- **Document Outline (`textDocument/documentSymbol`):** Navigate `%` directives, `$hash` entries, `@path` sections, tables, and array cursors.
- **Go to Definition (`textDocument/definition`):** Jump directly from any `$hash` reference to its `$hash <value>` definition line.
- **Completions (`textDocument/completion`):** Context-aware suggestions for `%v 1`, `%mode patch`, `%count`, `@.`, and defined `$hash` keys.

## Install

```bash
npm install -g @taut-format/lsp
```

Or run on-demand without global installation:

```bash
npx -y @taut-format/lsp --stdio
```

## Editor Setup

### Zed

Install the official Zed extension from `editors/zed/` (or via **Zed → Extensions → Install Dev Extension**). It automatically launches `taut-lsp` (or falls back to `npx -y @taut-format/lsp --stdio`).

### Neovim (0.11+ `vim.lsp.config`)

```lua
vim.filetype.add({ extension = { taut = "taut" } })

vim.lsp.config("taut_lsp", {
  cmd = { "taut-lsp", "--stdio" },
  filetypes = { "taut" },
  root_markers = { ".git" },
  settings = {
    taut = {
      format = { intern = true },
      diagnostics = { coreOnly = false },
    },
  },
})

vim.lsp.enable("taut_lsp")
```

### Helix (`~/.config/helix/languages.toml`)

```toml
[[language]]
name = "taut"
scope = "source.taut"
file-types = ["taut"]
indent = { tab-width = 2, unit = "  " }
language-servers = ["taut-lsp"]
auto-format = true

[language-server.taut-lsp]
command = "taut-lsp"
args = ["--stdio"]
```

### Emacs (`eglot`)

```elisp
(add-to-list 'eglot-server-programs
             '(taut-mode . ("taut-lsp" "--stdio")))
```

## Settings

| Setting | Default | Description |
| :--- | :--- | :--- |
| `taut.format.intern` | `true` | Enable FNV-1a 64-bit `$hash` value interning when formatting. |
| `taut.diagnostics.coreOnly` | `false` | Enforce Layer 1 Core JSON-only rules (flag Layer 2 envelope/patch/blob syntax). |
