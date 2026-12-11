# TAUT v1.0 Benchmark Results

- **Generated:** 2026-12-11
- **Runtime:** Node v26.13.1 (darwin arm64, Apple M1)
- **Tokenizers:** `o200k_base` (GPT-4o / o1 / o3), `cl100k_base` (GPT-4), `llama3` (Meta Llama 3 128k BPE), `mistral_sp` (SentencePiece BPE)
- **Datasets:** 12 total (8 synthetic + 4 real-world open-source fixtures)
- **Headline Comparison:** `TAUT v1.0` vs. `JSON (min / pretty)`, `TOON`, `JSONL`, `YAML`, `TOML`, `XML (min)`, `CSV/TSV (Flat Lower Bound)`

## 1. Token & Size Efficiency (`o200k_base`)

| Dataset | TAUT v1.0 | JSON (min) | JSON (pretty) | TOON | YAML | TOML | JSONL | XML (min) | CSV (Ref) | TSV (Ref) |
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
| 10. Real-World: simdjson Twitter API (10 tweets) | **9,907** | 10,779 | 14,300 | 12,459 | 12,315 | N/A | N/A | 13,233 | N/A | N/A |
| 11. Real-World: Swagger Petstore OpenAPI 3.0 | **4,637** | 3,913 | 6,886 | 4,726 | 4,646 | 6,218 | N/A | 5,478 | N/A | N/A |
| 12. Real-World: simdjson GitHub Events (15 events) | **8,805** | 9,192 | 10,963 | 9,987 | 9,788 | N/A | N/A | 10,412 | N/A | N/A |
| **Synthetic 8 Datasets Subtotal (`o200k_base`)** | **4,210** | 7,615 (-44.7%) | 11,668 (-63.9%) | 6,980 (-39.7%) | 9,705 (-56.6%) | N/A | N/A | 11,316 (-62.8%) | N/A | N/A |
| **Real-World 4 Fixtures Subtotal (`o200k_base`)** | **31,401** | 32,202 (-2.5%) | 44,326 (-29.2%) | 36,271 (-13.4%) | 37,017 (-15.2%) | N/A | N/A | 41,754 (-24.8%) | N/A | N/A |
| **All 12 Datasets Total (`o200k_base`)** | **35,611** | 39,817 (-10.6%) | 55,994 (-36.4%) | 43,251 (-17.7%) | 46,722 (-23.8%) | N/A | N/A | 53,070 (-32.9%) | N/A | N/A |
| **All 12 Datasets Total (`cl100k_base`)** | **36,371** | 40,291 (-9.7%) | 56,711 (-35.9%) | 44,079 (-17.5%) | 47,470 (-23.4%) | N/A | N/A | 53,867 (-32.5%) | N/A | N/A |
| **All 12 Datasets Total (`llama3` (Meta Llama 3 128k BPE))** | **35,767** | 39,691 (-9.9%) | 56,111 (-36.3%) | 43,459 (-17.7%) | 46,840 (-23.6%) | N/A | N/A | 53,261 (-32.8%) | N/A | N/A |
| **All 12 Datasets Total (`mistral_sp` (SentencePiece BPE))** | **50,073** | 54,844 (-8.7%) | 75,991 (-34.1%) | 58,022 (-13.7%) | 61,263 (-18.3%) | N/A | N/A | 69,464 (-27.9%) | N/A | N/A |
| **All 12 Datasets Total (UTF-8 Bytes)** | **123,186** | 140,729 (-12.5%) | 209,623 (-41.2%) | 153,381 (-19.7%) | 166,678 (-26.1%) | N/A | N/A | 184,066 (-33.1%) | N/A | N/A |

> **Flat Table Datasets (1, 2, 4) Total (`o200k_base`):** TAUT **2,721** vs. JSONL 6,313 (-56.9%) · CSV 4,184 (-35.0%) · TSV 4,081 (-33.3%)

## 2. Streaming & Truncation Recovery (10% / 25% / 50% / 75% / 90% + Newline Cutoff)

| Format | Crash Rate | Avg Valid Records Recovered | Newline-Boundary Cutoff Detected | Mid-Stream Syntax Error Detected | 10k-Row TTFR (µs, median) |
| :--- | ---: | ---: | :---: | :---: | ---: |
| TAUT v1.0 | 0% | 48.8% | PASS | PASS | 2.5 |
| JSONL | 0% | 49.6% | FAIL | PASS | 0.5 |
| JSON (min) | 100% | 0.0% | FAIL | PASS | N/A |
| YAML | 0% | 50.8% | FAIL | PASS | N/A |
| TOON | 100% | 0.0% | FAIL | PASS | N/A |

## 3. Zero-Noise Git Diff (Changed Lines / Changed Chars)

| Scenario | TAUT v1.0 | JSON (pretty) | JSON (min) | YAML | TOML | TOON | XML (pretty) |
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
| JSON (V8 Native) | V8 C++ Native | 135.9 | 0.43 | 310.4 | 0.12 | 1080.7 |
| TAUT v1.0 | Pure JS/TS | 58.3 | 0.62 | 92.1 | 0.97 | 58.5 |
| TOON | Pure JS/TS | 61.3 | 1.01 | 59.1 | 1.21 | 49.4 |
| TOML (smol-toml) | Pure JS/TS | 149.1 | 2.02 | 72.2 | 0.98 | 149.0 |
| XML (fast-xml-parser) | Pure JS/TS | 194.5 | 9.83 | 19.3 | 2.68 | 70.8 |
| YAML (js-yaml) | Pure JS/TS | 150.6 | 4.30 | 34.2 | 5.12 | 28.7 |

> **Repeated-String Interning Workload (`TAUT v1.0 ($hash interning active, 1,500 rows)`, 36.9 KB):** Parse **0.58 ms** (62.1 MB/s) · Stringify **0.77 ms** (46.5 MB/s).

### 4-2. TAUT v1.0 $O(N)$ Linearity & 10 MB Streaming Peak Heap

| Scale | Rows | Payload Size (bytes) | Parse Time (ms) | Throughput (MB/s) |
| :--- | ---: | ---: | ---: | ---: |
| ~1 KB | 20 | 768 | 0.01 | 83.7 |
| ~100 KB | 2,000 | 80,360 | 0.82 | 93.4 |
| ~10 MB | 200,000 | 8,831,164 | 104.45 | 80.6 |

> **10 MB Incremental Streaming (`TautStreamParser`, `retainBuffer: false`):** Emitted **200,000 rows**, heap delta **31.97 MB** (`--expose-gc` active).

## 5. Lossless Fidelity Matrix (JSON 1:1)

| Check | TAUT v1.0 | JSON | YAML | TOML | TOON | XML | CSV |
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

- **Rules:** 33 pure CFG productions (0 indentation-sensitive rules)
- **Size:** 2,387 bytes (58 lines, 733 `o200k_base` tokens)
- **Engine Verification:** Compiles with 0 errors on upstream `llama.cpp` (`b12977-1579b0254`) with live token masking (`63.4 t/s`), and passes offline Earley CFG verification (`verify:gbnf`, 0 left-recursion, 0 ambiguities).

### 6-B. Live LLM Read & Write Benchmark (`gemini-3.5-flash-lite`, 5 Trials)

Executed via `pnpm --filter @taut-format/benchmarks bench:llm -- --trials=5` (`n=60` read questions, `n=20` free-form write tasks, Wilson 95% confidence intervals):

| Format | Read Accuracy (95% CI) | Read Data Tokens | Read Avg Latency | Write Syntax Valid | Write Semantic Match | Write Output Tokens | Write Avg Latency |
| :--- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| **TAUT v1.0** | 85.0% (51/60) [73.9%, 91.9%] | **1,293** (-46.7%) | 934 ms | 85.0% (17/20) | 85.0% (17/20) | **201** (-31.4%) | **933 ms** |
| JSON (min) | 93.3% (56/60) [84.1%, 97.4%] | 2,427 | 896 ms | 100.0% (20/20) | 100.0% (20/20) | 293 | 1,020 ms |
| TOON | 98.3% (59/60) [91.1%, 99.7%] | 2,103 (-13.3%) | 917 ms | 95.0% (19/20) | 45.0% (9/20) | 236 (-19.5%) | 1,077 ms |
| YAML | 98.3% (59/60) [91.1%, 99.7%] | 2,922 (+20.4%) | 958 ms | 100.0% (20/20) | 95.0% (19/20) | 380 (+29.7%) | 1,075 ms |

> **Diagnostics:** TAUT achieved **45/45 (100%)** across uniform tables, deep nested objects, and `$hash` reverse-lookup questions (`read_uniform`, `read_nested`, `read_sparse/q2`, `read_logs/q1–q2`). The 9 read misses occurred on `read_sparse/q1` (4× returning `"ABSENT"` instead of `null`), `read_sparse/q3` (3×; JSON min also missed 4/5), and `read_logs/q3` (2×). All 3 TAUT write errors were unquoted digit-leading strings (`"1.0.0"`, `"0.0.0.0"`) in `write_nested`, subsequently clarified in `axis_llm.ts`'s `writeGuide`.

## Methodology Notes

- **Real-World Fixtures:** Datasets 9–12 are unmodified/sliced open-source JSON payloads bundled in `fixtures/` for offline reproducibility (see `fixtures/THIRD_PARTY_NOTICES.md` for exact provenance, licenses, and slice modifications). Every dataset is verified for lossless `parseCore(stringify(v))` roundtrip during Axis 1.
- **XML Fairness:** Axis 1 (Token/Byte Efficiency) and Axis 4 (Performance) use minified XML (`format: false`); Axis 3 (Git Diff) uses pretty-printed XML (`format: true`) so XML is evaluated in its strongest form on every axis.
- **Performance Metrics:** Axis 4-1 uses equal JIT warmup (5 iterations) and median latency (`>= 15` samples and `>= 150 ms` per format) on the same 1,500-row logical dataset. `ms/op` measures end-to-end wall-clock speed for the same data; `MB/s` measures raw wire-byte throughput on each format's own payload size (`Payload (KB)`).
- **TTFR (Axis 2):** Both TAUT (`TautStreamParser`) and JSONL are fed through an identical 4 KB chunked loop with 5 warmup runs and median over 50 iterations.
- **Fidelity Matrix (Axis 5):** Every format—including CSV via an RFC-4180 parser—is tested empirically under default serializer settings without external canonicalizers (e.g. RFC 8785 JCS or `js-yaml` `sortKeys: true`).

