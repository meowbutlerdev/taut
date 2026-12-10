# TAUT v1.0 Benchmarks

Reproducible, offline, zero-API-key benchmark suite evaluating **TAUT v1.0** across **4 format groups** and **5+1 axes**:

1. **Token & Size Efficiency** (`o200k_base`, `cl100k_base`, UTF-8 bytes) across **10 datasets**: 8 synthetic datasets (uniform table, sparse table, deep nested config, repeated-string logs, heterogeneous mixed array, multiline prompts/code, tiny break-even control, dense numeric matrix) + **2 real-world open-source fixtures** (`fixtures/`).
2. **Streaming & Truncation Recovery** (10% / 25% / 50% / 75% / 90% + exact newline-boundary cutoff + mid-stream syntax error + 10k-row median TTFR).
3. **Zero-Noise Git Diff** (exact LCS added+deleted line count & character delta across 5 editing/refactoring scenarios).
4. **Parsing & Serialization Performance** (warmed median `ms/op` and wire `MB/s` separating V8 C++ native vs. pure JS/TS parsers, `1 KB -> 100 KB -> 10 MB` $O(N)$ linearity, 10 MB incremental streaming peak heap with `--expose-gc`).
5. **Lossless Fidelity Matrix** (9-point empirical JSON 1:1 roundtrip, `__proto__` safety, and key-order canonical determinism checklist).
6. **Constrained Decoding Grammar Footprint** (static `spec/taut.gbnf` rule/size metrics).

## Real-World Open-Source Fixtures (`fixtures/`)

| Fixture | Source | License | Shape |
| :--- | :--- | :--- | :--- |
| `schemastore-dependabot.json` | [`SchemaStore/schemastore`](https://github.com/SchemaStore/schemastore) (`src/schemas/json/dependabot-2.0.json`) | Apache-2.0 | 51 KB deeply nested unstructured JSON Schema |
| `simdjson-twitter-10.json` | [`simdjson/simdjson`](https://github.com/simdjson/simdjson) (`jsonexamples/twitter.json`, first 10 statuses + `search_metadata`) | Apache-2.0 / MIT | 53 KB real-world nested REST API payload with nulls & multilingual Unicode |

Full third-party copyright notices, modification statements, and license texts are provided in [`fixtures/THIRD_PARTY_NOTICES.md`](fixtures/THIRD_PARTY_NOTICES.md).

## Run Locally

```bash
pnpm install
pnpm --filter @taut/core build
pnpm --filter @taut/benchmarks bench
```

Results are printed to stdout and written to [`RESULTS.md`](RESULTS.md).
