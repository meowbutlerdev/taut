<p align="center">
  <strong>English</strong> · <a href="./docs/i18n/README.ko.md">한국어</a><br />
  <a href="https://taut-playground.meowbutlerdev.workers.dev"><strong>Live Playground ↗</strong></a>
</p>

# TAUT — Token-Aligned Unified Text (`.taut`)

**TAUT (Spec v1.0)** is an **AI-native** data serialization format engineered from first principles for LLM agents, constrained decoding, streaming pipelines, and **Zero-Noise Git Diffs**—with **100% lossless 1:1 JSON round-trip** compatibility and a dedicated interactive reading & editing experience for humans.

> **Status:** `v1.0` Specification (ADR 0001–0006, EBNF, GBNF), Reference Implementation (`@taut-format/core@1.0.1`), Language-Agnostic Conformance Suite (**105 vectors**), 6-Axis Benchmarks, and [**Live Web Playground**](https://taut-playground.meowbutlerdev.workers.dev) (`@taut-format/playground@1.0.1`) are live.

## Why TAUT?

Existing formats were designed for an era when humans hand-typed config files and data payloads: **JSON** burns tokens on quotes, braces, and repeated keys and crashes on mid-stream truncation; **YAML** relies on fragile indentation that breaks constrained decoding and triggers noisy diff cascades; **CSV/JSONL** sacrifice nested structure or explicit EOF detection.

In the age of AI agents, **LLMs write most structured data while humans review diffs and inspect views**. TAUT deliberately trades hand-typing ergonomics for machine-optimal structure—minimizing tokens, guaranteeing deterministic truncation recovery (`@.`), eliminating structural Git diff noise, and keeping a pure LL(1) grammar—while giving humans an interactive viewer/editor instead of raw text.

## Three Core Pillars

1. **Extreme Token Efficiency:** Closing-brace-free flat path sections (`@http.tls`), tabular compression (`@users[id!:i name:s role:s?]`), array append cursors (`@orders[]`), and deterministic **FNV-1a 64-bit hash-based value interning (`$k9x2`)** cut `o200k_base` tokens by **43.5% vs. minified JSON** (**-38.4% vs. TOON**, **-31–33% vs. CSV/TSV**) across 8 synthetic structured workloads, while still beating minified JSON (**-2.0%**), TOON (**-13.2%**), YAML (**-17.1%**), and pretty JSON (**-29.3%**) on 2 real-world unstructured open-source fixtures (`SchemaStore` + `simdjson`).
2. **Heuristic-Free Deterministic Streaming Recovery:** Every document ends with an explicit 2-byte EOF sentinel (`@.`). Any cutoff prior to `@.`—including cleanly after a newline between row 49 and row 50—deterministically reports `truncated: true` while recovering 100% of prior committed records with **0% crash rate**.
3. **Zero-Noise Git Diffs:** Zero indentation, no closing braces, no commas, sorted canonical keys, hash-addressed `$` aliases (no sequential renumbering), `@orders[]` append cursors (no numeric index shifting), and Zig-style `|` multiline strings eliminate structural diff cascades.

### Three Non-Negotiable Foundations

- **Lossless JSON 1:1 Round-Trip (Layer 1 Core):** Pure JSON 6-type model (`null`, `boolean`, `number`, `string`, `array`, `object`), strict `~` (absent key) vs. `null` distinction, zero Norway-problem coercion (`"NO"`, `"yes"`, `"0123"`, `"true"` round-trip losslessly).
- **Constrained Decoding Native:** Pure indentation-free CFG with an official 33-rule [`spec/taut.gbnf`](spec/taut.gbnf) (2,387 bytes) for `llama.cpp`, `xgrammar`, and `Outlines`.
- **Linear $O(N)$ Single-Pass Parsing:** 1-byte LL(1) line & value dispatch with zero backtracking (**67–76 MB/s** in pure zero-dependency TypeScript—faster than TOON, `smol-toml`, `js-yaml`, and `fast-xml-parser`).

## Syntax Preview (TAUT v1.0)

```taut
%v 1
%count users=2
$a9f2 "engineering/platform/infrastructure"

@http.tls
enabled true
min_version "1.3"
alpn [h2 http/1.1]

@prompts.system
text |
|You are a precise code reviewer.
|Always return minimal diffs.
|Never fabricate APIs.

@users[id!:i name:s dept:s? bio:s?]
1 Alice $a9f2 null
2 Bob ~ "Lead dev"

@orders[]
id ord_101
total 49.5
@orders[].items[sku:s qty:i]
A1 2
B4 1
@.
```

- **Layer 1 (Core):** `@path`, `@path[cols]`, `@path[]`, `@=` root values, `$hash` interning, `|` zero-escape multiline, `~` absent sigil, `@.` EOF sentinel → **100% pure JSON 1:1 lossless round-trip**.
- **Layer 2 (Envelope · Patch · Blob):** `%` metadata headers (`%v`, `%count`, `%schema`), native incremental patch mode (`%mode patch` with `~key`, `@path ~`, and PK table upsert/delete), and `&sha256:...` external blob references to avoid Base64 token bombs.

### Native Incremental Patch (`%mode patch`)

Agents can update a 500-line state document by emitting only the changed lines in the exact same syntax:

```taut
%v 1
%mode patch

@http.tls
min_version "1.4"
~deprecated_cipher

@users[id!:i active:b]
2 true
~1
@.
```

## Benchmarks (4 Format Groups × 6 Axes)

Measured in [`benchmarks/RESULTS.md`](benchmarks/RESULTS.md) *(Node v26.13.1, darwin arm64, Apple M1)* across **10 datasets** — 8 synthetic structured workloads + 2 real-world open-source fixtures (`SchemaStore/schemastore` `dependabot-2.0.json` 51 KB + `simdjson/simdjson` `twitter.json` 10-tweet slice 53 KB):

### 1. Token & Byte Efficiency (`o200k_base`)

| Format | Synthetic 8 (`o200k_base`) | Real-World 2 (`o200k_base`) | All 10 Total (`o200k_base`) | All 10 UTF-8 Bytes |
| :--- | ---: | ---: | ---: | ---: |
| **TAUT v1.0** | **4,300** | **18,723** | **23,023** | **83,727 B** |
| JSON (min) | 7,615 (**-43.5%**) | 19,097 (**-2.0%**) | 26,712 (**-13.8%**) | 96,772 B (**-13.5%**) |
| TOON | 6,980 (**-38.4%**) | 21,558 (**-13.2%**) | 28,538 (**-19.3%**) | 101,421 B (**-17.4%**) |
| YAML (`js-yaml`) | 9,705 (**-55.7%**) | 22,583 (**-17.1%**) | 32,288 (**-28.7%**) | 115,903 B (**-27.8%**) |
| XML (min, `fast-xml-parser`) | 11,316 (**-62.0%**) | 25,864 (**-27.6%**) | 37,180 (**-38.1%**) | 130,717 B (**-35.9%**) |
| JSON (pretty) | 11,668 (**-63.1%**) | 26,477 (**-29.3%**) | 38,145 (**-39.6%**) | 144,217 B (**-41.9%**) |

> **Flat Table Datasets (1, 2, 4) Total (`o200k_base`):** TAUT **2,799** vs. JSONL 6,313 (**-55.7%**) · CSV 4,184 (**-33.1%**) · TSV 4,081 (**-31.4%**)

### 2. Streaming, Git Diff, Throughput & Fidelity Highlights

- **Streaming & Truncation Recovery:** **0% crash rate**, **PASS** newline-boundary cutoff detection (`@.`), **PASS** mid-stream syntax error detection (only format in the benchmark passing all checks), `2.8 µs` median TTFR on 10,000 rows (4 KB chunks).
- **Zero-Noise Git Diff:** Moving a nested config block up 1 level touches **`2L / 32c`** in TAUT vs. `16L / 269c` in JSON pretty, `13L / 182c` in YAML, `11L / 172c` in TOON, and `14L / 303c` in XML (pretty).
- **Parsing Throughput (1,500 rows, warmed median):** **TAUT `0.67 ms` (`73.4 MB/s`)** — #1 among pure JS/TS parsers (vs. TOON `1.01 ms`, `smol-toml` `2.12 ms`, `js-yaml` `4.39 ms`, `fast-xml-parser` `10.45 ms`), `$hash` interned workload `0.58 ms` parse / `0.72 ms` stringify, scaling linearly to **200,000 rows (~10 MB) in `109.04 ms` (`67.3 MB/s`)** (streaming heap delta `11.40 MB` with `--expose-gc`).
- **Lossless Fidelity Matrix:** **9/9 PASS** (`null` vs. `~`, Norway problem, reserved words, `"0123"`, `-0`, Unicode/emoji, 6-level nesting, `__proto__` safety, canonical key-order determinism) + verified 100% lossless roundtrip across all 10 datasets.
- **Constrained Decoding & Live LLM Validation (Axis 6-B):** `spec/taut.gbnf` (33 rules, 2,387 B) compiles cleanly on upstream **`llama.cpp` (`b12977`)** with live token masking (`63.4 t/s`) and passes offline Earley CFG verification with 0 ambiguities (`verify:gbnf`). In live `gemini-3.5-flash-lite` Read/Write tests (`bench:llm`), TAUT achieved **100% syntax validity & 100% semantic fidelity** on free-form generation (vs. TOON 50%) with **-31.4% fewer output tokens** and **-21.5% lower latency** than minified JSON, and **-45.7% fewer read input tokens** (`83.3%` read accuracy vs. JSON `91.7%`).

## Quick Start

```bash
pnpm install
pnpm build && pnpm test                              # Build packages + 105 conformance vectors + GBNF check + 3,000-case fuzzing
pnpm --filter @taut-format/benchmarks bench                 # Reproduce all offline benchmark axes & regenerate RESULTS.md
pnpm --filter @taut-format/benchmarks verify:gbnf           # Static + Earley CFG verification of spec/taut.gbnf
pnpm --filter @taut-format/benchmarks bench:llm -- --dry-run  # Opt-in LLM Read/Write harness (set GEMINI/OPENAI/ANTHROPIC key for live runs)
pnpm --filter @taut-format/playground dev                   # Launch 3-pane Web Playground with live 4-format byte/token comparison
```

```ts
import {
  applyPatch,
  format,
  parse,
  parseCore,
  recover,
  stringify,
} from "@taut-format/core";

const taut = stringify({
  users: [
    { id: 1, name: "Alice", role: "admin" },
    { id: 2, name: "Bob" },
  ],
});

// Strict Layer 1 Core (pure JSON 1:1)
const data = parseCore(taut);

// Heuristic-free truncation recovery (even on newline boundary without "@.")
const recovered = recover("@users[id name]\n1 Alice\n2 Bob\n");
// => { value: { users: [{ id: 1, name: "Alice" }, { id: 2, name: "Bob" }] }, meta: {}, truncated: true, truncatedAt: 29, activeSection: "users", error: null }

// Layer 2 Native Incremental Patch
const patched = applyPatch(
  { users: [{ id: 1, name: "Alice", active: false }] },
  "%v 1\n%mode patch\n@users[id!:i active:b]\n1 true\n@.\n",
);
```

## Repository Layout

- `spec/` — Formal EBNF (`grammar.ebnf`), Constrained Decoding (`taut.gbnf`), edge cases (`EDGE_CASES.md`), and language-agnostic conformance suite (`spec/conformance/`, 105 vectors across `valid`, `invalid`, `roundtrip`, `truncation`, `layer2`)
- `packages/core/` — Zero-dependency `@taut-format/core` v1.0 parser, canonical serializer, streaming recovery engine, and incremental patch applier
- `apps/playground/` — 3-pane static Web Playground (`JSON` · `TAUT v1.0 Canonical` · `Interactive View` + `@.` Truncation Recovery Simulator)
- `benchmarks/` — Reproducible 4-group × 6-axis benchmark suite and `RESULTS.md`
- `docs/adr/` — Architecture Decision Records (`ADR-0001`–`ADR-0006`)
- `docs/i18n/` — Localized README translations (`README.ko.md`)

### Viewer Ecosystem Roadmap

- [x] **Web Playground Interactive View:** Structured tables, collapsible objects, click-to-edit values synced live to Canonical Form, and `@.` truncation simulator
- [ ] **IDE Extension (VS Code / Cursor):** Live `.taut` preview, inline editing, and canonical formatting on save
- [ ] **OS Native Preview (macOS Quick Look):** Instant readable preview of `.taut` files directly from Finder

## Community, Contributing & Security

- **Discussions:** Use GitHub Discussions for general Q&A, token-efficiency ideas, inference-engine integration tips, and sharing implementations in other languages (Rust, Python, Go, etc.).
- **Issues & PRs:** Please read [CONTRIBUTING.md](CONTRIBUTING.md) and our [Code of Conduct](CODE_OF_CONDUCT.md) before opening bug reports, spec proposals, or pull requests.
- **Security:** To report security vulnerabilities privately, see [SECURITY.md](SECURITY.md).

## License

[MIT](LICENSE) — Third-party benchmark fixture notices and license texts are located in [`benchmarks/fixtures/THIRD_PARTY_NOTICES.md`](benchmarks/fixtures/THIRD_PARTY_NOTICES.md).
