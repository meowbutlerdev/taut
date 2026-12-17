# ADR-0011: IDE Extension Architecture (VS Code / Cursor MVP & Shared Language Services)

- **Status:** Accepted
- **Date:** 2026-12-17

## Context

With `@taut-format/core`, `@taut-format/schema-gbnf`, `@taut-format/cli`, `@taut-format/mcp`, and `@taut-format/ai` published in `v1.7.0`, developers inspecting, authoring, and debugging `.taut` files in modern editors (**VS Code**, **Cursor**, **Windsurf**, and **Zed**) need first-class IDE ergonomics:

1. Accurate syntax highlighting covering all TAUT v1.1 constructs (`%` envelope directives, `$hash` interning dictionary, `@path`, `@path[cols]` with schema/PK hints, `@path[+]`, `@path[.]`, `@path[]`, `~` absent/patch tokens, `|` multiline blocks, `&scheme:id` blob refs, and `@.` EOF sentinel).
2. Real-time diagnostics mapping `TautError` (`code`, `line`, `column`, `offset`) and truncation warnings directly onto editor ranges.
3. Safe canonical formatting on save powered by `@taut-format/core` `format()`, skipping formatting when syntax errors exist to avoid corrupting work-in-progress buffers.
4. One-click bidirectional `JSON ↔ TAUT` conversion.
5. A side-panel Interactive View preview visualizing parsed trees, tabular sections (explicitly distinguishing absent `~` from `null`), canonical JSON output, and estimated token savings vs. minified JSON.

Additionally, the monorepo's automated release pipeline publishes `./packages/*` to npm, while editor extensions are private workspace packages distributed via **VS Code Marketplace** and **Open VSX Registry**.

## Decision

### 1. Workspace Placement & Lockstep Versioning
- Place editor extensions under **`editors/`** (`editors/vscode/` for VS Code / Cursor / Windsurf) and register `"editors/*"` in `pnpm-workspace.yaml`.
- Mark `editors/vscode/package.json` as `"private": true` so `pnpm --filter "./packages/*" publish` in `.github/workflows/release.yml` never attempts to publish editor extensions to npm.
- Maintain Lockstep versioning (`1.7.0`, synced with all other workspace packages) and include `editors/vscode/package.json` in CI build/typecheck/test and release Lockstep verification.

### 2. Pure Language Service Separation (Zed-Ready)
- Isolate all editor-agnostic logic inside **`editors/vscode/src/services/`** with zero imports from `vscode`:
  - `diagnostics.ts`: Validates `.taut` buffers via `@taut-format/core` (`parse` + `parseWithRecovery`) and emits structured `TautDiagnostic` records (0-based line/column ranges, severity, error code).
  - `formatter.ts`: Runs `@taut-format/core` `format()` with configurable `intern` option and safely no-ops when the buffer has syntax errors.
  - `converter.ts`: Bidirectional `jsonToTaut()` and `tautToJson()` plus a lightweight `o200k_base`-calibrated token estimator for live savings metrics.
  - `previewModel.ts`: Builds a serializable Interactive View model (status, metrics, `$hash` dictionary entries, extracted tabular sections with explicit `absent` vs `null` cell metadata, recovered partial values on truncation, and JSON representation).
- This separation enables 100% deterministic unit testing with Vitest without booting an Electron Extension Host and allows future **Zed** integration (`editors/zed/` + stdio LSP / Tree-sitter) to reuse the same language service core.

### 3. Single-File CJS Bundling & Zero Runtime Dependencies
- Bundle `src/extension.ts` together with `@taut-format/core` into a single CommonJS output (`dist/extension.cjs`) via `esbuild` (`external: ["vscode"]`).
- Package `.vsix` artifacts with zero external `node_modules` dependencies for fast startup and dual compatibility across VS Code Marketplace and Open VSX (Cursor / Windsurf).
- Enforce a strict Webview `Content-Security-Policy` with per-render cryptographic `nonce` and zero external network assets; style exclusively with VS Code theme CSS variables (`--vscode-*`).

### 4. Spec Invariants in Editor Configuration
- `language-configuration.json` MUST NOT define line or block comment tokens, preserving **ADR-0003 (Zero Comments in Core Format)**.

## Consequences

- **Immediate DX Across VS Code & Cursor:** Developers get highlighting, live diagnostics, format-on-save, `JSON ↔ TAUT` conversion, and Interactive Preview in a tiny self-contained `.vsix`.
- **CI Safety:** Keeping extensions in `editors/` guarantees full CI verification (`build`, `typecheck`, `test`) without interfering with npm Trusted Publishing for `packages/*`.
- **Clean Path to Zed:** Pure TypeScript service modules can later be wrapped in a minimal stdio LSP server alongside a `tree-sitter-taut` grammar without duplicating diagnostic or formatting logic.
