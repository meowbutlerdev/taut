# Changelog

All notable changes to **TAUT** (Specification, `@taut/core`, and `@taut/playground`) will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and packages adhere to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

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
