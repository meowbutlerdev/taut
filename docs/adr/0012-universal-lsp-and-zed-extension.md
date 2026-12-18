# ADR-0012: Universal Language Server (`@taut-format/lsp`) & Zed Extension Architecture

- **Status:** Accepted
- **Date:** 2026-12-18
- **Target Specification:** TAUT v1.1

---

## 1. Context

`ADR-0011` established the VS Code / Cursor / Windsurf extension (`editors/vscode/`) with a clean separation between editor-agnostic language services and the VS Code extension host. However, developers working with AI agents and structured data increasingly use diverse editors — **Zed**, **Neovim**, **Helix**, **Emacs (`eglot`)**, and **Sublime Text** — none of which execute VS Code extensions.

Maintaining separate parser bindings or formatting logic per editor would violate TAUT's single-source-of-truth principle and duplicate maintenance effort across editors.

## 2. Decision

### 2.1 Zero-Dependency Universal LSP Server (`@taut-format/lsp`)

We introduce a standalone, zero-external-dependency Language Server Protocol (LSP 3.17) server package at `packages/lsp/` (`@taut-format/lsp`, CLI binary `taut-lsp`):

1. **Zero External Runtime Dependencies:** Depends strictly on `@taut-format/core` and Node.js built-ins (`node:process`, `node:buffer`). Implements RFC-compliant `Content-Length` byte-framed JSON-RPC 2.0 over `stdio` without pulling in `vscode-languageserver` or third-party transport stacks.
2. **Core LSP 3.17 Capabilities:**
   - **Real-Time Diagnostics (`textDocument/publishDiagnostics`):** Exact 0-based `Range`, error code (`TautErrorCode`), and deterministic truncation recovery hints (`MISSING_EOF_SENTINEL` → `@.`). Supports `taut.diagnostics.coreOnly`.
   - **Canonical Document Formatting (`textDocument/formatting`):** Powered by `@taut-format/core` `format()` with `taut.format.intern`. Never corrupts work-in-progress buffers on syntax errors.
   - **Contextual Hover (`textDocument/hover`):** Resolves `$hash` interning references inline (showing the referenced value and byte size), documents `@path[cols]` table schemas and type/PK hints, `%` envelope directives, `&scheme:id` blob references, and `@.` EOF sentinels.
   - **Document Outline (`textDocument/documentSymbol`):** Extracts `%` directives, `$hash` definitions, `@path` sections, `@path[cols]` tables, and `@path[]` cursors for breadcrumbs and Go-to-Symbol navigation.
   - **Go to Definition (`textDocument/definition`):** Jumps from any `$hash` reference in a key-value line or table cell directly to its `$hash <value>` definition line.
   - **Completions (`textDocument/completion`):** Suggests `%v 1`, `%mode patch`, `%count`, `@.` EOF sentinel, and defined `$hash` keys in context.
3. **Universal Editor Reach:** Any LSP-capable editor (Zed, Neovim, Helix, Emacs, Sublime Text) connects immediately via `taut-lsp --stdio` (or `npx -y @taut-format/lsp --stdio`).

### 2.2 First-Class Zed Extension (`editors/zed/`)

We add a native Zed extension at `editors/zed/` built on `zed_extension_api`:

1. **Language Server Integration:** Registers `taut-lsp` for the `TAUT` language. Resolves a globally installed `taut-lsp` binary on `$PATH` first, and gracefully falls back to `npx -y @taut-format/lsp --stdio` via Zed's managed Node runtime.
2. **Language Configuration (`languages/taut/config.toml`):** Registers `.taut` files with 2-space indentation, `[]`/`""` bracket pairs, and **zero comment tokens** (enforcing `ADR-0003`).
3. **Tree-sitter Queries (`highlights.scm`, `outline.scm`):** Provides canonical TAUT v1.1 highlight and outline queries ready to pair with a `tree-sitter-taut` grammar repository.

## 3. Consequences

- **Positive:** One zero-dependency LSP package (`@taut-format/lsp`) unlocks diagnostics, formatting, hover, outline, go-to-definition, and completions across Zed, Neovim, Helix, Emacs, and Sublime Text simultaneously.
- **Positive:** `@taut-format/lsp` is automatically version-locked and published to npm alongside `@taut-format/{core,schema-gbnf,cli,mcp,ai}` via `.github/workflows/release.yml`.
- **Trade-off:** Zed syntax highlighting beyond LSP requires publishing a dedicated `tree-sitter-taut` grammar repository (referenced in `editors/zed/extension.toml` once published); LSP diagnostics, formatting, hover, symbols, go-to-definition, and completions work immediately without it.
