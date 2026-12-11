# TAUT v1.0 Benchmark Results

- **Generated:** 2026-12-11
- **Runtime:** Node v26.13.1 (darwin arm64, Apple M1)
- **Tokenizers:** `o200k_base` (GPT-4o / o1 / o3) & `cl100k_base` (GPT-4) via `gpt-tokenizer`
- **Datasets:** 10 total (8 synthetic + 2 real-world open-source fixtures)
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
| **Synthetic 8 Datasets Subtotal (`o200k_base`)** | **4,210** | 7,615 (-44.7%) | 11,668 (-63.9%) | 6,980 (-39.7%) | 9,705 (-56.6%) | N/A | N/A | 11,316 (-62.8%) | N/A | N/A |
| **Real-World 2 Fixtures Subtotal (`o200k_base`)** | **17,959** | 19,097 (-6.0%) | 26,477 (-32.2%) | 21,558 (-16.7%) | 22,583 (-20.5%) | N/A | N/A | 25,864 (-30.6%) | N/A | N/A |
| **All 10 Datasets Total (`o200k_base`)** | **22,169** | 26,712 (-17.0%) | 38,145 (-41.9%) | 28,538 (-22.3%) | 32,288 (-31.3%) | N/A | N/A | 37,180 (-40.4%) | N/A | N/A |
| **All 10 Datasets Total (`cl100k_base`)** | **22,883** | 27,267 (-16.1%) | 38,817 (-41.0%) | 29,337 (-22.0%) | 33,007 (-30.7%) | N/A | N/A | 37,967 (-39.7%) | N/A | N/A |
| **All 10 Datasets Total (UTF-8 Bytes)** | **80,241** | 96,772 (-17.1%) | 144,217 (-44.4%) | 101,421 (-20.9%) | 115,903 (-30.8%) | N/A | N/A | 130,717 (-38.6%) | N/A | N/A |

> **Flat Table Datasets (1, 2, 4) Total (`o200k_base`):** TAUT **2,721** vs. JSONL 6,313 (-56.9%) · CSV 4,184 (-35.0%) · TSV 4,081 (-33.3%)

## 2. Streaming & Truncation Recovery (10% / 25% / 50% / 75% / 90% + Newline Cutoff)

| Format | Crash Rate | Avg Valid Records Recovered | Newline-Boundary Cutoff Detected | Mid-Stream Syntax Error Detected | 10k-Row TTFR (µs, median) |
| :--- | ---: | ---: | :---: | :---: | ---: |
| TAUT v1.0 | 0% | 48.8% | PASS | PASS | 2.6 |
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
| JSON (V8 Native) | V8 C++ Native | 135.9 | 0.44 | 301.1 | 0.12 | 1082.0 |
| TAUT v1.0 | Pure JS/TS | 58.3 | 0.67 | 85.4 | 0.98 | 57.9 |
| TOON | Pure JS/TS | 61.3 | 1.03 | 58.3 | 1.12 | 53.3 |
| TOML (smol-toml) | Pure JS/TS | 149.1 | 2.16 | 67.3 | 0.98 | 149.3 |
| XML (fast-xml-parser) | Pure JS/TS | 194.5 | 9.79 | 19.4 | 2.68 | 71.0 |
| YAML (js-yaml) | Pure JS/TS | 150.6 | 4.33 | 34.0 | 5.17 | 28.4 |

> **Repeated-String Interning Workload (`TAUT v1.0 ($hash interning active, 1,500 rows)`, 36.9 KB):** Parse **0.58 ms** (61.9 MB/s) · Stringify **0.77 ms** (46.7 MB/s).

### 4-2. TAUT v1.0 $O(N)$ Linearity & 10 MB Streaming Peak Heap

| Scale | Rows | Payload Size (bytes) | Parse Time (ms) | Throughput (MB/s) |
| :--- | ---: | ---: | ---: | ---: |
| ~1 KB | 20 | 768 | 0.01 | 82.9 |
| ~100 KB | 2,000 | 80,360 | 0.83 | 92.3 |
| ~10 MB | 200,000 | 8,831,164 | 107.07 | 78.7 |

> **10 MB Incremental Streaming (`TautStreamParser`, `retainBuffer: false`):** Emitted **200,000 rows**, heap delta **32.05 MB** (`--expose-gc` active).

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

## 6. Constrained Decoding Grammar (`spec/taut.gbnf`) & Axis 6-B Verification

### 6-A. Grammar Footprint

- **Rules:** 33 pure CFG productions (0 indentation-sensitive rules)
- **Size:** 2,387 bytes (58 lines, 733 `o200k_base` tokens, single-line `llama.cpp` GBNF format)

### 6-B. GBNF Static/Dynamic Verification & Live LLM Benchmark

1. **Upstream `llama.cpp` Native C++ Cross-Check (`b12977-1579b0254`):**
   - Compiled `spec/taut.gbnf` directly via `llama-cli --grammar-file spec/taut.gbnf` with `Qwen/Qwen2.5-0.5B-Instruct-GGUF:Q4_K_M` — **0 grammar parse errors**, live token masking active (`63.4 t/s` on Apple M1).
2. **Offline Static & Earley CFG Verifier (`pnpm --filter @taut-format/benchmarks verify:gbnf`):**
   - **Static CFG Checks:** `root` present, **0** undefined symbols, **0** unreachable rules, **0** left-recursive rules, **0** nullable loops (81 desugared CFG symbols).
   - **Dynamic Corpus Acceptance:** Canonical roundtrip **25/25 PASS**, canonicalized valid **38/38 PASS**, Layer 2 **4/4 PASS**, targeted edge-case probes **11/11 PASS**, synthetic benchmark datasets **8/8 PASS** (**0 ambiguous derivations**); invalid lexical/syntax **18/20 rejected** (remaining 2 are table column-count mismatches intentionally deferred from generic CFG to schema-compiled GBNF).
3. **Live LLM Read & Write Benchmark (`gemini-3.5-flash-lite`, 1 trial baseline prior to symmetric read-guide / multi-trial update; re-run with `--trials=5`):**

| Format | Read Accuracy | Read Data Tokens | Read Avg Latency | Write Syntax Valid | Write Semantic Match | Write Output Tokens | Write Avg Latency |
| :--- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| **TAUT v1.0** | 83.3% (10/12) | **1,318** (`1,293` post-opt) | 905 ms | **100.0% (4/4)** | **100.0% (4/4)** | **201** | 999 ms |
| JSON (min) | 91.7% (11/12) | 2,427 | 899 ms | 100.0% (4/4) | 100.0% (4/4) | 293 | 1,273 ms |
| TOON | 100.0% (12/12) | 2,103 | 686 ms | 100.0% (4/4) | 50.0% (2/4) | 235 | 725 ms |
| YAML | 100.0% (12/12) | 2,922 | 1,342 ms | 100.0% (4/4) | 100.0% (4/4) | 381 | 1,115 ms |

## Methodology Notes

- **Real-World Fixtures:** Datasets 9 and 10 are unmodified/sliced open-source JSON payloads (`SchemaStore/schemastore` `dependabot-2.0.json`, Apache-2.0; `simdjson/simdjson` `twitter.json` first 10 statuses + `search_metadata`, Apache-2.0/MIT) bundled in `fixtures/` for offline reproducibility. Every dataset is verified for lossless `parseCore(stringify(v))` roundtrip during Axis 1.
- **XML Fairness:** Axis 1 (Token/Byte Efficiency) and Axis 4 (Performance) use minified XML (`format: false`); Axis 3 (Git Diff) uses pretty-printed XML (`format: true`) so XML is evaluated in its strongest form on every axis.
- **Performance Metrics:** Axis 4-1 uses equal JIT warmup (5 iterations) and median latency (`>= 15` samples and `>= 150 ms` per format) on the same 1,500-row logical dataset. `ms/op` measures end-to-end wall-clock speed for the same data; `MB/s` measures raw wire-byte throughput on each format's own payload size (`Payload (KB)`).
- **TTFR (Axis 2):** Both TAUT (`TautStreamParser`) and JSONL are fed through an identical 4 KB chunked loop with 5 warmup runs and median over 50 iterations.
- **Fidelity Matrix (Axis 5):** Every format—including CSV via an RFC-4180 parser—is tested empirically under default serializer settings without external canonicalizers (e.g. RFC 8785 JCS or `js-yaml` `sortKeys: true`).

