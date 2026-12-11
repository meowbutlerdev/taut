# Changelog

All notable changes to **TAUT** (Specification, `@taut-format/core`, and `@taut-format/playground`) will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and packages adhere to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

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
