# Changelog

All notable changes to **TAUT** (Specification, `@taut-format/core`, `@taut-format/schema-gbnf`, `@taut-format/cli`, `@taut-format/mcp`, `@taut-format/ai`, `@taut-format/lsp`, `taut-format` Python, `TautFormat` Swift SPM, `taut-format` Rust, `taut-format` Go, `taut-format-vscode`, `zed-taut`, and `@taut-format/playground`) will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and packages adhere to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [1.10.1](https://github.com/meowbutlerdev/taut/compare/v1.10.0...v1.10.1) (2026-12-26)


### Fixed

* harden parser depth, streaming, GBNF refs, stdio framing, and CI pinning ([#12](https://github.com/meowbutlerdev/taut/issues/12)) ([5084c52](https://github.com/meowbutlerdev/taut/commit/5084c52d5bd33c253c88c7b1336664d10e0cb93c))

## [1.10.0](https://github.com/meowbutlerdev/taut/compare/v1.9.0...v1.10.0) (2026-12-23)


### Added

* add tree-sitter-taut grammar and prepare Zed registry extension ([3d814bb](https://github.com/meowbutlerdev/taut/commit/3d814bbace4bcfdaca8b612fcb110a23c93b194c))
* **tree-sitter:** add Spec v1.1 tree-sitter-taut grammar and corpus tests ([7b71ab5](https://github.com/meowbutlerdev/taut/commit/7b71ab5022d7ea9d6d1a96f8edc474a6871fc2a3))
* **zed:** wire tree-sitter-taut grammar and sync highlight queries ([cf5a426](https://github.com/meowbutlerdev/taut/commit/cf5a4263b4390ded54611d76679aef259b882926))


### Fixed

* resolve tree-sitter corpus failures and sync docs ([ccffdc0](https://github.com/meowbutlerdev/taut/commit/ccffdc0b799cc4f374532c1623baa6d75d267ad2))
* **tree-sitter:** fix quoted path segments and %count pair parsing ([856d51d](https://github.com/meowbutlerdev/taut/commit/856d51de9acee70ae2e4bc9de50a5b132837af4b))
* **tree-sitter:** match 2+ char base36 hash IDs without truncating ([97ee5b9](https://github.com/meowbutlerdev/taut/commit/97ee5b95b2ff8453bcf5e477c7be8579947e7449))

## [1.9.0] - 2026-12-18

### Added
- **Zero-Dependency Universal Language Server (`@taut-format/lsp`, `taut-lsp` binary, `ADR-0012`):**
  - Implemented standalone LSP 3.17 stdio server (`packages/lsp/`) using byte-accurate `Content-Length` JSON-RPC 2.0 framing with zero external runtime dependencies beyond `@taut-format/core`.
  - Provides real-time diagnostics (`textDocument/publishDiagnostics`), Canonical Form formatting (`textDocument/formatting`), contextual Hover (`$hash` resolution, `@path[cols]` PK/type schema, `%` directives, `&blob`, `@.`), Document Outline (`textDocument/documentSymbol`), `$hash` Go-to-Definition (`textDocument/definition`), and context-aware completions (`textDocument/completion`) for Zed, Neovim, Helix, Emacs (`eglot`), and Sublime Text.
- **Native Zed Editor Extension (`editors/zed/`, `ADR-0012`):**
  - Added `zed_extension_api` Rust WASM extension (`extension.toml`, `Cargo.toml`, `src/lib.rs`) connecting Zed directly to `taut-lsp` (with automatic `npx -y @taut-format/lsp --stdio` fallback), plus `.taut` language configuration (`languages/taut/config.toml`) and Tree-sitter highlight/outline queries (`highlights.scm`, `outline.scm`).
- **VS Code / Cursor Extension LSP Feature Parity & Automated `.vsix` Release (`editors/vscode/`, `.github/workflows/release.yml`):**
  - Integrated `@taut-format/lsp` Hover, `$hash` Go-to-Definition, Document Outline, and Completions directly into `editors/vscode/` (bundled into a single zero-runtime-dependency `114.7 KB` CJS bundle).
  - Added `publish-vsix` job to `.github/workflows/release.yml` to automatically package `.vsix`, attach it to GitHub Releases, and optionally publish to VS Code Marketplace (`VSCE_PAT`) and Open VSX (`OVSX_PAT`).

### Changed
- Expanded `.github/workflows/release.yml` Lockstep verification to cover all 16 targets (`packages/lsp/package.json`, `packages/lsp/src/server.ts`, `editors/zed/extension.toml`, `editors/zed/Cargo.toml` added) and synchronized Lockstep version `1.9.0` across all packages (format specification remains `Spec v1.1`), updating `README.md`, `docs/i18n/README.ko.md`, and `docs/adr/README.md`.

## [1.8.1] - 2026-12-17

### Added
- **Official `crates.io` Publishing Pipeline (`packages/rust/`, `.github/workflows/release.yml`):**
  - Added `publish-crates` job to `.github/workflows/release.yml` gated on all 4 language test suites (`verify`, `verify-python`, `verify-rust`, `verify-go`).
  - Added `readme`, `homepage`, and `exclude = ["tests/conformance.rs"]` packaging metadata to `packages/rust/Cargo.toml`, plus self-contained unit tests in `packages/rust/src/lib.rs` so `cargo publish` tarball verification runs offline without requiring parent monorepo fixtures.
  - Added `cargo add taut-format` installation guide to `packages/rust/README.md`.
- **Official Go `go get` Submodule Distribution (`packages/go/`):**
  - Switched `packages/go/go.mod` to the canonical GitHub module path for `go get` installation alongside the `packages/go/v1.8.1` submodule tag.
  - Updated `packages/go/conformance_test.go` to gracefully skip monorepo-only fixture lookups when tested outside the monorepo while keeping streaming, JSON bridge, and 1,500-case fuzzing active everywhere.

### Changed
- Synchronized lockstep version `1.8.1` across all 12 package manifests (`core`, `schema-gbnf`, `cli`, `mcp`, `ai`, `playground`, `editors/vscode`, `benchmarks`, `packages/python/pyproject.toml`, `packages/python/src/taut_format/__init__.py`, `packages/rust/Cargo.toml`, and `packages/go/version.go`; format specification remains `Spec v1.1`), and updated `README.md` and `docs/i18n/README.ko.md`.

## [1.8.0] - 2026-12-17

### Added
- **VS Code / Cursor / Windsurf Extension MVP (`editors/vscode/`, `ADR-0011`):**
  - Added TextMate v1.1 grammar (`syntaxes/taut.tmLanguage.json`) and zero-comment `language-configuration.json` (`ADR-0003`).
  - Built editor-agnostic language service modules (`src/services/{diagnostics,formatter,converter,previewModel}.ts`) providing real-time syntax diagnostics, `@taut-format/core` `format()` canonical formatting on save, bidirectional `JSON ↔ TAUT` conversion, and a side-panel Interactive Preview Webview (`Tables` / `Tree` / `JSON` / `$hash Dictionary` + token savings stats under Strict CSP + nonce).
  - Bundled into a single zero-runtime-dependency CJS bundle (`dist/extension.cjs`, 98.4 KB via `esbuild`) with 16/16 Vitest tests passing and wired into `pnpm-workspace.yaml` (`"editors/*"`).
- **Official Zero-Dependency Rust Crate (`taut-format`, `packages/rust/`):**
  - Implemented `std`-only Rust 1.70+ crate (`parse_core`, `parse`, `parse_with_recovery`, `recover`, `stringify`, `format`, `apply_patch`, `TautStreamParser`, and RFC 8259 JSON bridge `from_json`/`to_json`) with zero external crate dependencies.
  - Verified against all **115 language-agnostic conformance vectors**, incremental streaming, and 1,500 deterministic fuzz round-trip cases (`cargo test`: 7/7 suites, 0 failures), with `verify-rust` added to CI and release workflows.
- **Official Zero-Dependency Go Module (`taut-format`, `packages/go/`):**
  - Implemented pure Go 1.21+ standard-library module (`ParseCore`, `Parse`, `ParseWithRecovery`, `Recover`, `Stringify`, `Format`, `ApplyPatch`, `StreamParser`, `FromJSON`/`ToJSON`) with zero external dependencies.
  - Verified against all **115 language-agnostic conformance vectors**, incremental streaming, and 1,500 deterministic fuzz round-trip cases (`go test` & `go vet`: 7/7 suites, 0 failures), with `verify-go` added to CI and release workflows.
- **MCP Directory Readiness (`packages/mcp/`):**
  - Added `packages/mcp/smithery.yaml` and expanded `packages/mcp/README.md` with ready-to-paste client configs for Claude Code, Cursor, Claude Desktop, VS Code, and Cline.

### Changed
- Expanded `.github/workflows/release.yml` Lockstep version verification and pre-publish test gates to include `editors/vscode/package.json`, `packages/rust/Cargo.toml`, `packages/go/version.go`, `verify-rust`, and `verify-go`.
- Synchronized lockstep version `1.8.0` across all 12 package manifests (`core`, `schema-gbnf`, `cli`, `mcp`, `ai`, `playground`, `editors/vscode`, `benchmarks`, `packages/python/pyproject.toml`, `packages/python/src/taut_format/__init__.py`, `packages/rust/Cargo.toml`, and `packages/go/version.go`; format specification remains `Spec v1.1`), and updated `README.md`, `docs/i18n/README.ko.md`, and `docs/adr/README.md`.

## [1.7.0] - 2026-12-16

### Added
- **Zero-Dependency MCP Context Compression Server & Middleware (`@taut-format/mcp`, `ADR-0009`):**
  - Added zero-external-dependency MCP stdio server (`packages/mcp/`, `taut-mcp` binary) implementing newline-delimited JSON-RPC 2.0 (`2025-03-26` / `2024-11-05`) with a `10 MiB` `maxInputBytes` safety guard and stateless in-memory execution.
  - Exposed 7 MCP tools (`taut_compress_context`, `taut_encode`, `taut_decode`, `taut_recover`, `taut_patch`, `taut_validate`, `taut_schema_to_gbnf`) and 2 compact LLM reference prompts (`taut_read_guide`, `taut_write_guide`).
  - Exported programmatic Savings Guard middleware (`compressToolResult`, `wrapMcpTool`) ensuring non-negative token/byte compression over minified JSON (9/9 unit & stdio E2E tests passing).
- **Framework-Agnostic AI / LLM Adapter (`@taut-format/ai`, `ADR-0010`):**
  - Added zero-external-dependency, runtime-agnostic adapter (`packages/ai/`, Node/Deno/Bun/Browser/Edge compatible with no `node:*` imports) for Vercel AI SDK, OpenAI, Anthropic, Gemini, `llama.cpp`, Ollama, and vLLM.
  - Implemented 5 core primitives: `toPromptContext` (Savings Guard + conditional `formatHint` + XML tag wrapping), `parseModelOutput` (non-throwing Dual-Read + code-fence stripping + deterministic `recover()` + JSON fallback), `createStructuredOutputSpec` (JSON Schema → GBNF + validation + system prompt + `toLlamaCppParams()`), `decodeTautStream` (`AsyncIterable<string>` incremental row streaming), and `wrapToolExecute` (11/11 tests passing).
- **CI & Playground Test Hardening:**
  - Added `verify-swift` (`macos-latest`, `swift test`) job in `.github/workflows/ci.yml` and upgraded GitHub Actions workflows to Node 24 native `v6` actions.
  - Added Vitest unit tests (`apps/playground/test/compare.test.ts`, 6/6 passing) for playground YAML/TOON serializers, token estimation, and format comparison metrics, and standardized the playground `TAUT` label.

### Changed
- Expanded `.github/workflows/release.yml` Lockstep version verification to cover all workspace packages (`core`, `schema-gbnf`, `cli`, `mcp`, `ai`, `playground`, `benchmarks`, `packages/python/pyproject.toml`, and `packages/python/src/taut_format/__init__.py` `__version__`).
- Synchronized lockstep version `1.7.0` across `@taut-format/core`, `@taut-format/schema-gbnf`, `@taut-format/cli`, `@taut-format/mcp`, `@taut-format/ai`, `taut-format` (Python), `@taut-format/playground`, and `@taut-format/benchmarks` (format specification remains `Spec v1.1`), and updated `README.md`, `docs/i18n/README.ko.md`, and `docs/adr/README.md`.

## [1.6.0] - 2026-12-16

### Added
- **CLI JSONL / NDJSON Stream Encoding (`@taut-format/cli`):**
  - Added `taut encode --from jsonl` (alias `ndjson`) and automatic `.jsonl` / `.ndjson` extension detection to convert newline-delimited JSON streams into Canonical TAUT tables (`@[...]`) with 1-based line-number syntax error reporting.
  - Added `--root <key>` to wrap JSONL records under a top-level object key (e.g., `taut encode events.jsonl --root events` → `@events[...]`).
- **CLI Optional Exact Tokenizer Support (`@taut-format/cli`):**
  - Added `taut stats -t, --tokenizer <name>` (`estimate`, `o200k`, `cl100k`, `p50k`, `r50k`, `llama3`, `mistral`) with zero added runtime dependencies — dynamically loading installed `gpt-tokenizer`, `llama3-tokenizer-js`, or `mistral-tokenizer-js` packages (including CWD `node_modules` fallback for globally installed CLI) while preserving the zero-dependency `o200k_base` estimator as default (32/32 CLI tests passing).
- **Automated Release Pipeline (`.github/workflows/release.yml`):**
  - Added GitHub Release (`release.published`) workflow verifying Lockstep package versions and running full TypeScript & Python test suites before publishing `@taut-format/core`, `@taut-format/schema-gbnf`, and `@taut-format/cli` to npm (`--provenance`) and `taut-format` to PyPI via Trusted Publishing (OIDC).

### Changed
- Added `repository.directory: "packages/core"` in `packages/core/package.json` for npm provenance verification.
- Synchronized lockstep version `1.6.0` across `@taut-format/core`, `@taut-format/schema-gbnf`, `@taut-format/cli`, `taut-format` (Python), `@taut-format/playground`, and `@taut-format/benchmarks` (format specification remains `Spec v1.1`), and updated `README.md`, `docs/i18n/README.ko.md`, and `packages/cli/README.md`.

## [1.5.0] - 2026-12-14

### Added
- **JSON Schema → Dedicated TAUT GBNF Compiler (`@taut-format/schema-gbnf`, `ADR-0008`):**
  - Added zero-dependency TypeScript ESM package `packages/schema-gbnf` (`compileSchemaToGbnf`, `validateGbnf`) compiling JSON Schema (Draft 2020-12 / Draft-07) into `llama.cpp`, `xgrammar`, and `Outlines`-compatible single-line TAUT v1.1 GBNF grammars.
  - Locks exact table column counts `N`, UTF-8 codepoint-sorted headers, `:i/:n/:s/:b/:a/:o/?` type hints, `x-taut-pk` (`!`), strict `~` (absent) vs. `null` separation, Norway-safe canonical `enum`/`const` literals, `@path[]` cursor arrays, `prefixItems` tuples, local `$defs`/`$ref` with automatic recursive inline lowering, `allOf`/`anyOf`/`oneOf`, and standard string `format` rules.
  - Verified with 16 test suites covering static CFG analysis (0 undefined refs, 0 unreachable rules, 0 left recursion, 0 nullable loops), Earley CFG ambiguity checks, `spec/taut.gbnf` subset conformance, and `@taut-format/core` `parseCore()` soundness.
- **CLI GBNF Compilation Subcommand (`@taut-format/cli`):**
  - Added `taut gbnf [file]` with `--no-type-hints`, `--allow-envelope`, `--allow-intern`, `--allow-multiline`, `--bare-strings`, `--curly-quantifiers`, `--no-comments`, `--json`, and `-o/--output` (25/25 CLI tests passing).
- **Playground Live Schema → GBNF Studio (`@taut-format/playground`):**
  - Added a topbar mode switcher (`Workbench` | `Schema → GBNF`) with 3 interactive JSON Schema presets, live GBNF compilation, option toggles, static validation badge, rule/byte/table stats, and `.gbnf` copy/download.

### Changed
- Synchronized lockstep version `1.5.0` across `@taut-format/core`, `@taut-format/schema-gbnf`, `@taut-format/cli`, `taut-format` (Python), `@taut-format/playground`, and `@taut-format/benchmarks` (format specification remains `Spec v1.1`), and updated `README.md`, `docs/i18n/README.ko.md`, and `.gitignore` (Python build/cache ignores).

## [1.4.0] - 2026-12-13

### Added
- **Official Zero-Dependency Python Package (`taut-format`, `packages/python/`):**
  - Implemented Python 3.10+ PEP 561 typed package (`parse_core`, `parse`, `parse_with_recovery`, `recover`, `stringify`, `format_taut`, `apply_patch`, `TautStreamParser`, plus `dumps`/`loads` aliases) with zero runtime dependencies.
  - Verified against all **115 language-agnostic conformance vectors**, 4 streaming parser tests, and 1,700 seeded round-trip fuzz cases (`unittest`: 0 failures), with Python 3.10 / 3.12 / 3.13 CI matrix added in `.github/workflows/ci.yml`.

### Changed
- Synchronized lockstep version `1.4.0` across `@taut-format/core`, `@taut-format/cli`, `taut-format` (Python), `@taut-format/playground`, and `@taut-format/benchmarks` (format specification remains `Spec v1.1`), and updated `README.md` and `docs/i18n/README.ko.md`.

## [1.3.0] - 2026-12-13

### Added
- **Official Zero-Dependency Swift Package (`TautFormat`, `packages/swift/`):**
  - Implemented Swift 5.9+ SPM package (`macOS 13+` / `iOS 16+`) with `parseCore`, `parse`, `recover`, `stringify`, `format`, `applyPatch`, and a pure-Swift RFC 8259 JSON bridge (`fromJSONData`, `toJSONData`, `decodeDualJSONData`).
  - Verified against all **115 language-agnostic conformance vectors** plus JSON bridge & dual-read test suites (`swift test`: 6 suites, 0 failures).
- **CLI Validation & Incremental Patch Subcommands (`@taut-format/cli`):**
  - Added `taut validate [file]` with strict Spec v1.1 core validation, `--layer2`, `-q/--quiet`, `--json` (structured `TautError` code/line/column/offset), and CI exit codes (`0`/`1`/`2`).
  - Added `taut patch <base> <patch>` to apply Layer 2 `%mode patch` documents onto `.taut` or `.json` bases with Canonical TAUT or JSON (`--json` / `--pretty`) output, `--no-intern`, `-w/--write`, `-o/--output`, and `stdin` (`-`) piping (22/22 CLI tests passing).
- **Multi-Model LLM Benchmark Harness Upgrade (`benchmarks/src/axis_llm.ts`):**
  - Added `TAUT (no-intern)` read control group (`intern: false`), multi-model execution flags (`--all-available`, `--models=...`, `--formats=...`, `--json-out=...`), per-dataset read breakdowns, and cross-model summary tables.

### Changed
- Synchronized lockstep version `1.3.0` across `@taut-format/core`, `@taut-format/cli`, `@taut-format/playground`, and `@taut-format/benchmarks` (format specification remains `Spec v1.1`), and updated `README.md`, `docs/i18n/README.ko.md`, and `packages/cli/README.md`.

## [1.2.0] - 2026-12-13

### Added
- **Official Zero-Dependency CLI (`@taut-format/cli`, `taut` binary):**
  - Added 5 subcommands supporting both file arguments and `stdin`/`stdout` piping: `encode` (JSON → Canonical TAUT with `--no-intern`), `decode` (TAUT → lossless JSON with `--pretty`), `format` (`--write` in-place canonicalization and `--check` CI verification), `recover` (heuristic-free `@.` truncation recovery as JSON), and `stats` (UTF-8 byte & `o200k_base`-calibrated token estimate comparison table + `--json`).
  - Built using Node.js native `node:util` `parseArgs` with zero external runtime dependencies beyond `@taut-format/core`, backed by 16 Vitest unit & filesystem integration tests.

### Changed
- Synchronized lockstep version `1.2.0` across `@taut-format/core`, `@taut-format/cli`, `@taut-format/playground`, and `@taut-format/benchmarks` (format specification remains `Spec v1.1`), and updated `README.md` and `docs/i18n/README.ko.md` with CLI usage and repository layout entries.

## [1.1.0] - 2026-12-11

### Added
- **TAUT v1.1 Hybrid Table + Tail Sub-Section (`ADR-0007`, `%v 1`-compatible):**
  - Added **Tail Sub-Section (`@path[.]`)** to attach nested objects or extra keys onto the most recently parsed object element of a table or cursor array, and **Table Append (`@path[+]`)** to resume a previously declared table schema without repeating column headers (including root `@[+]`/`@[.]` and nested cursor paths).
  - Updated formal grammars (`spec/grammar.ebnf`, `spec/taut.gbnf` — 35 rules, 2,525 bytes, 0 Earley ambiguities), edge-case documentation (`spec/EDGE_CASES.md`), and conformance suite (+10 vectors → **115 vectors** across `valid`, `invalid`, `roundtrip`, `truncation`, `layer2`, **120/120 tests passing**).
  - Implemented Hybrid Table selection and emission (`selectHybridTableColumns`, `emitHybridTable`) in `@taut-format/core`, improving real-world token efficiency on `simdjson` Twitter (`-8.1%` → `-13.1%`), `simdjson` GitHub Events (`-4.2%` → `-5.8%`), Real-World 4 subtotal (`-2.5%` → `-4.6%` vs. JSON min, `-15.3%` vs. TOON), and All-12 total (`-10.6%` → `-12.3%` `o200k_base`, `-11.6%` `llama3`, `-10.6%` `mistral_sp`).

### Changed
- **Benchmark Label & Guide Refinement (`benchmarks/`):**
  - Clarified `~` (absent key) vs. `null` distinction in `axis_llm.ts` `readGuide`; 5-trial `gemini-3.5-flash-lite` re-run achieved **100.0% syntax & 100.0% semantic match (20/20)** on free-form generation (vs. TOON `50.0%`) and **93.3% (14/15)** on sparse table reading (beating minified JSON's `66.7%`).
  - Simplified benchmark output format labels from hardcoded `TAUT v1.0` to `TAUT` with `Spec: v1.1` header metadata across `benchmarks/src/` and `benchmarks/RESULTS.md`.
- Synchronized lockstep version `1.1.0` across `@taut-format/core`, `@taut-format/playground`, and `@taut-format/benchmarks`, and updated `README.md`, `docs/i18n/README.ko.md`, `packages/core/README.md`, and `docs/adr/README.md`.

### Fixed
- Fixed a pre-existing streaming parser classification bug in `TautStreamParser` (`packages/core/src/recovery.ts`) where nested cursor sub-section headers (`@path[].sub`) could be misclassified as table headers.

## [1.0.2] - 2026-12-11

### Added
- **Multi-Tokenizer & Expanded Real-World Benchmark Suite (`benchmarks/`):**
  - Added optional non-OpenAI tokenizer evaluation (`llama3-tokenizer-js` for Meta Llama 3 128k BPE, `mistral-tokenizer-js` for SentencePiece BPE) alongside `o200k_base` and `cl100k_base` in `axis_tokens.ts`.
  - Bundled 2 additional open-source real-world fixtures (`openapi-petstore3.json` from `swagger-api/swagger-petstore`, Apache-2.0; `simdjson-github-events-15.json` from `simdjson/simdjson-data`, Apache-2.0 / MIT) with full provenance and modification notices in `benchmarks/fixtures/THIRD_PARTY_NOTICES.md` (12 datasets total).
  - Added multi-trial support (`--trials=N`) with Wilson 95% confidence intervals, symmetric format read guides, and digit-leading string quoting guidance in `axis_llm.ts`, recording 5-trial `gemini-3.5-flash-lite` results (`n=60` read / `n=20` write) in `benchmarks/RESULTS.md`.

### Changed
- **100% `%v 1`-Compatible Canonical Serializer Optimization (`packages/core/`, `docs/adr/0004`):**
  - Enabled inline object emission (`key {k1 v1 k2 v2}`) for compact flat child objects (1–4 primitive keys, `childPath.length >= 16`, without duplicating parent headers), eliminating redundant deep `@path` header repetition.
  - Tuned `$hash` string-interning break-even threshold to `(bytes - 14) * freq > bytes + 18` to better reflect BPE token savings.
  - Improved real-world token efficiency on `SchemaStore` (`+3.7%` → `-3.2%` vs. JSON min) and `simdjson` Twitter (`-6.3%` → `-8.1%`), and synthetic 8-dataset savings (`-43.5%` → `-44.7%`), with zero Git Diff regression and 109/109 tests passing.
- Synchronized `benchmarks/RESULTS.md`, `README.md`, `docs/i18n/README.ko.md`, and `packages/core/README.md` to 12-dataset / 3-tokenizer-family / 5-trial LLM results and lockstep version `1.0.2`.

## [1.0.1] - 2026-12-11

### Added
- **Axis 6-B Constrained Decoding & LLM Verification (`benchmarks/`):**
  - Added static + Earley CFG grammar verifier (`pnpm --filter @taut-format/benchmarks verify:gbnf`) checking reachability, productivity, left-recursion, and ambiguity across `spec/taut.gbnf`.
  - Added opt-in live LLM Read/Write benchmark harness (`pnpm --filter @taut-format/benchmarks bench:llm`, zero extra SDK dependencies) comparing JSON (min), YAML, TOON, and TAUT v1.0 across Gemini, OpenAI, and Anthropic, with live `gemini-3.5-flash-lite` measurements recorded in `benchmarks/RESULTS.md`.
- **Playground Multi-Format Live Comparison (`apps/playground/`):**
  - Added zero-dependency YAML 1.2 & TOON serializers and an `o200k_base`-calibrated BPE token estimator (`src/compare.ts`) comparing **TAUT v1.0, JSON (min), TOON, and YAML** bytes and tokens in real time (`14.00 kB` gzipped JS).
  - Polished typography, spacing, and responsive comparison cards while preserving fixed-height panes and truncation recovery lab layout.
- **npm Package Publishing Metadata (`packages/core/`):**
  - Published `@taut-format/core@1.0.1` to npm with `packages/core/README.md`, `packages/core/LICENSE`, `files`, `keywords`, and `publishConfig.access = "public"`.

### Changed
- Unified workspace package scope and lockstep version (`1.0.1`) under `@taut-format/*` (`@taut-format/core`, `@taut-format/playground`, `@taut-format/benchmarks`) across all packages and documentation.
- Reordered `.github/workflows/ci.yml` to run `pnpm build` before `pnpm typecheck` and removed duplicate `pnpm` version specification in `pnpm/action-setup@v4`.

### Fixed
- **Upstream `llama.cpp` GBNF Compatibility (`spec/taut.gbnf`):** Collapsed multiline rule continuations (`inline-value`, `quoted-string`) into single-line GBNF rules (`2,387 bytes`, 33 rules), verified on `llama.cpp` (`b12977-1579b0254`) with 0 grammar parse errors and live token masking (`63.4 t/s`).

## [1.0.0] - 2026-12-10

### Added
- **TAUT v1.0 Specification (`spec/`, `docs/adr/`):**
  - Architecture Decision Records (`ADR-0001` through `ADR-0006`).
  - Formal EBNF grammar (`spec/grammar.ebnf`), official 33-rule Constrained Decoding grammar (`spec/taut.gbnf`), and edge-case specification (`spec/EDGE_CASES.md`).
  - Language-agnostic Conformance Suite (`spec/conformance/`) with 105 test vectors across `valid`, `invalid`, `roundtrip`, `truncation`, and `layer2`.
- **Reference Implementation (`@taut/core@1.0.0`):**
  - Zero-dependency strict TypeScript ESM 1-byte LL(1) single-pass parser (`parseCore`, `parse`), deterministic Canonical Form serializer/formatter (`stringify`, `format`) with FNV-1a 64-bit hash-based value interning (`$hash`), heuristic-free streaming truncation recovery (`recover`, `TautStreamParser`), and Layer 2 native incremental patch applier (`applyPatch`).
- **Benchmarks (`@taut/benchmarks@1.0.0`):**
  - Reproducible 4-group × 6-axis benchmark suite (`benchmarks/RESULTS.md`) covering token efficiency (`o200k_base` / `cl100k_base`), truncation recovery, Zero-Noise Git Diff, throughput & $O(N)$ linearity, 9-point lossless fidelity, and GBNF footprint.
- **Interactive Web Playground (`@taut/playground@1.0.0`):**
  - 3-pane static playground (`JSON` · `TAUT v1.0 Canonical` · `Interactive View`) with live inline editing and `@.` Truncation Recovery Simulator.
