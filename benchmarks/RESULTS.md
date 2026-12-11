# TAUT Benchmark Results

- **Spec:** `v1.1` (Hybrid Table + Tail Sub-Section, `%v 1`-compatible)
- **Generated:** 2026-12-11
- **Runtime:** Node v26.13.1 (darwin arm64, Apple M1)
- **Tokenizers:** `o200k_base` (GPT-4o / o1 / o3), `cl100k_base` (GPT-4), `llama3` (Meta Llama 3 128k BPE), `mistral_sp` (SentencePiece BPE)
- **Datasets:** 12 total (8 synthetic + 4 real-world open-source fixtures)
- **Headline Comparison:** `TAUT` vs. `JSON (min / pretty)`, `TOON`, `JSONL`, `YAML`, `TOML`, `XML (min)`, `CSV/TSV (Flat Lower Bound)`

## 1. Token & Size Efficiency (`o200k_base`)

| Dataset | TAUT | JSON (min) | JSON (pretty) | TOON | YAML | TOML | JSONL | XML (min) | CSV (Ref) | TSV (Ref) |
| :--- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 1. Uniform Table (50 rows) | **834** | 1,589 | 2,643 | 1,000 | 2,024 | 1,984 | 1,634 | 2,339 | 945 | 872 |
| 2. Sparse Table (50 rows, ~65% density) | **636** | 1,044 | 1,836 | 1,352 | 1,358 | N/A | 1,089 | 1,578 | 596 | 627 |
| 3. Deep Nested Config | **178** | 187 | 308 | 218 | 229 | 230 | N/A | 294 | N/A | N/A |
| 4. Repeated Strings Logs (60 rows) | **1,251** | 3,535 | 4,799 | 2,767 | 4,012 | 4,010 | 3,590 | 4,555 | 2,643 | 2,582 |
| 5. Heterogeneous Mixed Array | **56** | 59 | 117 | 82 | 93 | N/A | N/A | 124 | N/A | N/A |
| 6. Multiline Prompts & Code | **179** | 178 | 197 | 181 | 189 | 181 | N/A | 186 | N/A | N/A |
| 7. Tiny Object (Break-Even Control) | **22** | 25 | 40 | 24 | 25 | 28 | N/A | 38 | N/A | N/A |
| 8. Dense Numeric Matrix (60×4 floats) | **1,054** | 998 | 1,728 | 1,356 | 1,775 | 1,299 | N/A | 2,202 | N/A | N/A |
| 9. Real-World: SchemaStore Dependabot Schema | **8,052** | 8,318 | 12,177 | 9,099 | 10,268 | 10,751 | N/A | 12,631 | N/A | N/A |
| 10. Real-World: simdjson Twitter API (10 tweets) | **9,366** | 10,779 | 14,300 | 12,459 | 12,315 | N/A | N/A | 13,233 | N/A | N/A |
| 11. Real-World: Swagger Petstore OpenAPI 3.0 | **4,637** | 3,913 | 6,886 | 4,726 | 4,646 | 6,218 | N/A | 5,478 | N/A | N/A |
| 12. Real-World: simdjson GitHub Events (15 events) | **8,660** | 9,192 | 10,963 | 9,987 | 9,788 | N/A | N/A | 10,412 | N/A | N/A |
| **Synthetic 8 Datasets Subtotal (`o200k_base`)** | **4,210** | 7,615 (-44.7%) | 11,668 (-63.9%) | 6,980 (-39.7%) | 9,705 (-56.6%) | N/A | N/A | 11,316 (-62.8%) | N/A | N/A |
| **Real-World 4 Fixtures Subtotal (`o200k_base`)** | **30,715** | 32,202 (-4.6%) | 44,326 (-30.7%) | 36,271 (-15.3%) | 37,017 (-17.0%) | N/A | N/A | 41,754 (-26.4%) | N/A | N/A |
| **All 12 Datasets Total (`o200k_base`)** | **34,925** | 39,817 (-12.3%) | 55,994 (-37.6%) | 43,251 (-19.3%) | 46,722 (-25.2%) | N/A | N/A | 53,070 (-34.2%) | N/A | N/A |
| **All 12 Datasets Total (`cl100k_base`)** | **35,695** | 40,291 (-11.4%) | 56,711 (-37.1%) | 44,079 (-19.0%) | 47,470 (-24.8%) | N/A | N/A | 53,867 (-33.7%) | N/A | N/A |
| **All 12 Datasets Total (`llama3` (Meta Llama 3 128k BPE))** | **35,091** | 39,691 (-11.6%) | 56,111 (-37.5%) | 43,459 (-19.3%) | 46,840 (-25.1%) | N/A | N/A | 53,261 (-34.1%) | N/A | N/A |
| **All 12 Datasets Total (`mistral_sp` (SentencePiece BPE))** | **49,023** | 54,844 (-10.6%) | 75,991 (-35.5%) | 58,022 (-15.5%) | 61,263 (-20.0%) | N/A | N/A | 69,464 (-29.4%) | N/A | N/A |
| **All 12 Datasets Total (UTF-8 Bytes)** | **120,605** | 140,729 (-14.3%) | 209,623 (-42.5%) | 153,381 (-21.4%) | 166,678 (-27.6%) | N/A | N/A | 184,066 (-34.5%) | N/A | N/A |

> **Flat Table Datasets (1, 2, 4) Total (`o200k_base`):** TAUT **2,721** vs. JSONL 6,313 (-56.9%) · CSV 4,184 (-35.0%) · TSV 4,081 (-33.3%)

## 2. Streaming & Truncation Recovery (10% / 25% / 50% / 75% / 90% + Newline Cutoff)

| Format | Crash Rate | Avg Valid Records Recovered | Newline-Boundary Cutoff Detected | Mid-Stream Syntax Error Detected | 10k-Row TTFR (µs, median) |
| :--- | ---: | ---: | :---: | :---: | ---: |
| TAUT | 0% | 48.8% | PASS | PASS | 2.7 |
| JSONL | 0% | 49.6% | FAIL | PASS | 0.5 |
| JSON (min) | 100% | 0.0% | FAIL | PASS | N/A |
| YAML | 0% | 50.8% | FAIL | PASS | N/A |
| TOON | 100% | 0.0% | FAIL | PASS | N/A |

## 3. Zero-Noise Git Diff (Changed Lines / Changed Chars)

| Scenario | TAUT | JSON (pretty) | JSON (min) | YAML | TOML | TOON | XML (pretty) |
| :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| 1. Append 1 leaf key to nested object | **1L / 18c** | 3L / 80c | 2L / 127c | 1L / 23c | 1L / 20c | 1L / 23c | 1L / 41c |
| 2. Edit 1 line inside multiline prompt | **2L / 57c** | 2L / 179c | 2L / 177c | 2L / 59c | 2L / 173c | 2L / 171c | 2L / 55c |
| 3. Move nested config block up 1 level (refactor) | **2L / 32c** | 16L / 269c | 2L / 180c | 13L / 182c | 2L / 34c | 11L / 172c | 14L / 303c |
| 4. Insert new repeated string into value-interned log | **4L / 130c** | 4L / 92c | 2L / 522c | 2L / 70c | 4L / 74c | 3L / 87c | 4L / 97c |
| 5. Prepend element with sub-table to orders[] array | **5L / 51c** | 13L / 173c | 2L / 369c | 6L / 83c | 11L / 90c | 6L / 77c | 11L / 161c |

## 4. Parsing & Serialization Performance

### 4-1. Throughput (Identical 1,500-Row Dataset, Warmed Median)

| Format | Runtime | Payload (KB) | Parse (ms/op) | Parse (MB/s) | Stringify (ms/op) | Stringify (MB/s) |
| :--- | :--- | ---: | ---: | ---: | ---: | ---: |
| JSON (V8 Native) | V8 C++ Native | 135.9 | 0.43 | 305.7 | 0.14 | 973.6 |
| TAUT | Pure JS/TS | 58.3 | 0.66 | 86.8 | 0.99 | 57.4 |
| TOON | Pure JS/TS | 61.3 | 1.03 | 58.1 | 1.25 | 48.0 |
| TOML (smol-toml) | Pure JS/TS | 149.1 | 2.12 | 68.7 | 1.01 | 143.9 |
| XML (fast-xml-parser) | Pure JS/TS | 194.5 | 9.43 | 20.2 | 2.86 | 66.3 |
| YAML (js-yaml) | Pure JS/TS | 150.6 | 4.60 | 32.0 | 5.54 | 26.5 |

> **Repeated-String Interning Workload (`TAUT ($hash interning active, 1,500 rows)`, 36.9 KB):** Parse **0.62 ms** (58.4 MB/s) · Stringify **0.75 ms** (47.9 MB/s).

### 4-2. TAUT $O(N)$ Linearity & 10 MB Streaming Peak Heap

| Scale | Rows | Payload Size (bytes) | Parse Time (ms) | Throughput (MB/s) |
| :--- | ---: | ---: | ---: | ---: |
| ~1 KB | 20 | 768 | 0.01 | 69.8 |
| ~100 KB | 2,000 | 80,360 | 0.97 | 78.7 |
| ~10 MB | 200,000 | 8,831,164 | 116.72 | 72.2 |

> **10 MB Incremental Streaming (`TautStreamParser`, `retainBuffer: false`):** Emitted **200,000 rows**, heap delta **6.37 MB** (`--expose-gc` active).

## 5. Lossless Fidelity Matrix (JSON 1:1)

| Check | TAUT | JSON | YAML | TOML | TOON | XML | CSV |
| :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| null vs absent key (~) | **PASS** | PASS | PASS | FAIL | PASS | FAIL | FAIL |
| Norway problem ("NO", "on") | **PASS** | PASS | PASS | PASS | PASS | PASS | PASS |
| Reserved word strings ("true", "null") | **PASS** | PASS | PASS | PASS | PASS | FAIL | PASS |
| Numeric-looking string ("0123") | **PASS** | PASS | PASS | PASS | PASS | FAIL | PASS |
| -0 normalization to 0 | **PASS** | PASS | PASS | PASS | PASS | PASS | FAIL |
| Unicode & surrogate-pair emoji | **PASS** | PASS | PASS | PASS | PASS | PASS | PASS |
| Deep nesting (6 levels) | **PASS** | PASS | PASS | PASS | PASS | PASS | FAIL |
| __proto__ own-property safety | **PASS** | PASS | PASS | PASS | FAIL | FAIL | FAIL |
| Canonical determinism (key-order) | **PASS** | FAIL | FAIL | FAIL | FAIL | FAIL | FAIL |

## 6. Constrained Decoding Grammar Footprint (`spec/taut.gbnf`)

- **Rules:** 35 pure CFG productions (0 indentation-sensitive rules)
- **Size:** 2,525 bytes (60 lines, 785 `o200k_base` tokens)
- **Engine Verification:** `v1.0` base verified on upstream `llama.cpp` (`b12977-1579b0254`, `63.4 t/s`), and `v1.1` 35-rule grammar passes offline Earley CFG verification (`verify:gbnf`, 0 left-recursion, 0 ambiguities).

### 6-B. Live LLM Read & Write Benchmark (`gemini-3.5-flash-lite`, 5 Trials)

Executed via `pnpm --filter @taut-format/benchmarks bench:llm -- --trials=5` (`n=60` read questions, `n=20` free-form write tasks, Wilson 95% confidence intervals):

| Format | Read Accuracy (95% CI) | Read Data Tokens | Read Avg Latency | Write Syntax Valid | Write Semantic Match | Write Output Tokens | Write Avg Latency |
| :--- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| **TAUT** | 81.7% (49/60) [70.1%, 89.4%] | **1,293** (-46.7%) | 868 ms | **100.0% (20/20)** | **100.0% (20/20)** | **201** (-31.4%) | 916 ms |
| JSON (min) | 91.7% (55/60) [81.9%, 96.4%] | 2,427 | 814 ms | 100.0% (20/20) | 100.0% (20/20) | 293 | 866 ms |
| TOON | 100.0% (60/60) [94.0%, 100.0%] | 2,103 (-13.3%) | 923 ms | 100.0% (20/20) | 50.0% (10/20) | 238 (-18.8%) | 864 ms |
| YAML | 96.7% (58/60) [88.6%, 99.1%] | 2,922 (+20.4%) | 795 ms | 100.0% (20/20) | 100.0% (20/20) | 378 (+29.0%) | 846 ms |

> **Diagnostics:** TAUT achieved **100.0% syntax validity & 100.0% semantic fidelity (20/20)** on free-form generation (vs. TOON 50.0% semantic) with **-31.4% fewer output tokens** than minified JSON. On Read comprehension, TAUT scored **15/15 (100%)** on uniform tables, **15/15 (100%)** on deep nested config, and **14/15 (93.3%)** on sparse `~` vs. `null` tables (beating minified JSON's 10/15, with 5/5 on `read_sparse/q1`). All remaining 10 misses occurred on `read_logs` (`$hash`-dense 20-row table: 5× `q1` hash confusion, 5× `q3` row-max lookup on `flash-lite`).

## Methodology Notes

- **Real-World Fixtures:** Datasets 9–12 are unmodified/sliced open-source JSON payloads bundled in `fixtures/` for offline reproducibility (see `fixtures/THIRD_PARTY_NOTICES.md` for exact provenance, licenses, and slice modifications). Every dataset is verified for lossless `parseCore(stringify(v))` roundtrip during Axis 1.
- **XML Fairness:** Axis 1 (Token/Byte Efficiency) and Axis 4 (Performance) use minified XML (`format: false`); Axis 3 (Git Diff) uses pretty-printed XML (`format: true`) so XML is evaluated in its strongest form on every axis.
- **Performance Metrics:** Axis 4-1 uses equal JIT warmup (5 iterations) and median latency (`>= 15` samples and `>= 150 ms` per format) on the same 1,500-row logical dataset. `ms/op` measures end-to-end wall-clock speed for the same data; `MB/s` measures raw wire-byte throughput on each format's own payload size (`Payload (KB)`).
- **TTFR (Axis 2):** Both TAUT (`TautStreamParser`) and JSONL are fed through an identical 4 KB chunked loop with 5 warmup runs and median over 50 iterations.
- **Fidelity Matrix (Axis 5):** Every format—including CSV via an RFC-4180 parser—is tested empirically under default serializer settings without external canonicalizers (e.g. RFC 8785 JCS or `js-yaml` `sortKeys: true`).

