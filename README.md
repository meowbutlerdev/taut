<p align="center">
  <strong>English</strong> · <a href="./docs/i18n/README.ko.md">한국어</a><br />
  <a href="https://taut-playground.meowbutlerdev.workers.dev"><strong>Live Playground ↗</strong></a>
</p>

# TAUT — Token-Aligned Unified Text (`.taut`)

**TAUT (Spec v1.1)** is an **AI-native** data serialization format engineered from first principles for LLM agents, constrained decoding, streaming pipelines, and **Zero-Noise Git Diffs**—with **100% lossless 1:1 JSON round-trip** compatibility and a dedicated interactive reading & editing experience for humans.

> **Status:** `v1.1` Specification (ADR 0001–0012, EBNF, GBNF), Reference Implementation (`@taut-format/core@1.9.0`), Schema-Compiled GBNF Generator (`@taut-format/schema-gbnf@1.9.0`), CLI (`@taut-format/cli@1.9.0`), MCP Server & Middleware (`@taut-format/mcp@1.9.0`), AI/LLM Adapter (`@taut-format/ai@1.9.0`), Universal LSP (`@taut-format/lsp@1.9.0`), Python (`taut-format@1.9.0`), Swift SPM (`TautFormat`), Rust (`taut-format@1.9.0`), Go (`taut-format@1.9.0`), VS Code / Cursor Extension (`editors/vscode/`), Zed Extension (`editors/zed/`), Tree-sitter Grammar (`editors/tree-sitter-taut/`), Language-Agnostic Conformance Suite (**115 vectors**), 6-Axis Benchmarks, and [**Live Web Playground**](https://taut-playground.meowbutlerdev.workers.dev) (`@taut-format/playground@1.9.0`) are live.

## Why TAUT?

Existing formats were designed for an era when humans hand-typed config files and data payloads: **JSON** burns tokens on quotes, braces, and repeated keys and crashes on mid-stream truncation; **YAML** relies on fragile indentation that breaks constrained decoding and triggers noisy diff cascades; **CSV/JSONL** sacrifice nested structure or explicit EOF detection.

In the age of AI agents, **LLMs write most structured data while humans review diffs and inspect views**. TAUT deliberately trades hand-typing ergonomics for machine-optimal structure—minimizing tokens, guaranteeing deterministic truncation recovery (`@.`), eliminating structural Git diff noise, and keeping a pure LL(1) grammar—while giving humans an interactive viewer/editor instead of raw text.

## Three Core Pillars

1. **Extreme Token Efficiency:** Closing-brace-free flat path sections (`@http.tls`), **Hybrid Tables** (`@users[cols]` with **Tail Sub-Section** `@path[.]` and **Table Append** `@path[+]`), array append cursors (`@orders[]`), compact flat-object inlining, and deterministic **FNV-1a 64-bit hash-based value interning (`$k9x2`)** cut `o200k_base` tokens by **44.7% vs. minified JSON** (**-39.7% vs. TOON**, **-33–35% vs. CSV/TSV**) across 8 synthetic structured workloads, while still beating minified JSON (**-4.6%**), TOON (**-15.3%**), YAML (**-17.0%**), and pretty JSON (**-30.7%**) across 4 real-world unstructured open-source fixtures (`SchemaStore`, `simdjson` Twitter & GitHub Events, `Swagger Petstore OpenAPI 3.0`)—validated across OpenAI (`o200k_base`/`cl100k_base`), Meta Llama 3, and Mistral SentencePiece tokenizers.
2. **Heuristic-Free Deterministic Streaming Recovery:** Every document ends with an explicit 2-byte EOF sentinel (`@.`). Any cutoff prior to `@.`—including cleanly after a newline between row 49 and row 50—deterministically reports `truncated: true` while recovering 100% of prior committed records with **0% crash rate**.
3. **Zero-Noise Git Diffs:** Zero indentation, no closing braces, no commas, sorted canonical keys, hash-addressed `$` aliases (no sequential renumbering), `@orders[]` append cursors (no numeric index shifting), and Zig-style `|` multiline strings eliminate structural diff cascades.

### Three Non-Negotiable Foundations

- **Lossless JSON 1:1 Round-Trip (Layer 1 Core):** Pure JSON 6-type model (`null`, `boolean`, `number`, `string`, `array`, `object`), strict `~` (absent key) vs. `null` distinction, zero Norway-problem coercion (`"NO"`, `"yes"`, `"0123"`, `"true"` round-trip losslessly).
- **Constrained Decoding Native:** Pure indentation-free CFG with an official 35-rule [`spec/taut.gbnf`](spec/taut.gbnf) (2,525 bytes) for `llama.cpp`, `xgrammar`, and `Outlines`.
- **Linear $O(N)$ Single-Pass Parsing:** 1-byte LL(1) line & value dispatch with zero backtracking (**72–87 MB/s** in pure zero-dependency TypeScript—faster than TOON, `smol-toml`, `js-yaml`, and `fast-xml-parser`).

## Syntax Preview (TAUT v1.1)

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

- **Layer 1 (Core):** `@path`, `@path[cols]`, Hybrid Tables (`@path[.]` Tail Sub-Section & `@path[+]` Table Append), `@path[]`, `@=` root values, `$hash` interning, `|` zero-escape multiline, `~` absent sigil, `@.` EOF sentinel → **100% pure JSON 1:1 lossless round-trip**.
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

Measured in [`benchmarks/RESULTS.md`](benchmarks/RESULTS.md) *(Node v26.13.1, darwin arm64, Apple M1)* across **12 datasets** — 8 synthetic structured workloads + 4 real-world open-source fixtures (`SchemaStore/schemastore` `dependabot-2.0.json`, `simdjson/simdjson` `twitter.json` 10-tweet slice, `swagger-api/swagger-petstore` OpenAPI 3.0.4, and `simdjson/simdjson-data` `github_events.json` 15-event slice):

### 1. Token & Byte Efficiency (`o200k_base`)

| Format | Synthetic 8 (`o200k_base`) | Real-World 4 (`o200k_base`) | All 12 Total (`o200k_base`) | All 12 UTF-8 Bytes |
| :--- | ---: | ---: | ---: | ---: |
| **TAUT** | **4,210** | **30,715** | **34,925** | **120,605 B** |
| JSON (min) | 7,615 (**-44.7%**) | 32,202 (**-4.6%**) | 39,817 (**-12.3%**) | 140,729 B (**-14.3%**) |
| TOON | 6,980 (**-39.7%**) | 36,271 (**-15.3%**) | 43,251 (**-19.3%**) | 153,381 B (**-21.4%**) |
| YAML (`js-yaml`) | 9,705 (**-56.6%**) | 37,017 (**-17.0%**) | 46,722 (**-25.2%**) | 166,678 B (**-27.6%**) |
| XML (min, `fast-xml-parser`) | 11,316 (**-62.8%**) | 41,754 (**-26.4%**) | 53,070 (**-34.2%**) | 184,066 B (**-34.5%**) |
| JSON (pretty) | 11,668 (**-63.9%**) | 44,326 (**-30.7%**) | 55,994 (**-37.6%**) | 209,623 B (**-42.5%**) |

> **Flat Table Datasets (1, 2, 4) Total (`o200k_base`):** TAUT **2,721** vs. JSONL 6,313 (**-56.9%**) · CSV 4,184 (**-35.0%**) · TSV 4,081 (**-33.3%**)
> **Cross-Tokenizer Consistency (All 12 Total vs. JSON min / TOON):** `cl100k_base` **-11.4% / -19.0%** · Meta Llama 3 128k BPE **-11.6% / -19.3%** · Mistral SentencePiece BPE **-10.6% / -15.5%**

### 2. Streaming, Git Diff, Throughput & Fidelity Highlights

- **Streaming & Truncation Recovery:** **0% crash rate**, **PASS** newline-boundary cutoff detection (`@.`), **PASS** mid-stream syntax error detection (only format in the benchmark passing all checks), `2.7 µs` median TTFR on 10,000 rows (4 KB chunks).
- **Zero-Noise Git Diff:** Moving a nested config block up 1 level touches **`2L / 32c`** in TAUT vs. `16L / 269c` in JSON pretty, `13L / 182c` in YAML, `11L / 172c` in TOON, and `14L / 303c` in XML (pretty).
- **Parsing Throughput (1,500 rows, warmed median):** **TAUT `0.66 ms` (`86.8 MB/s`)** — within ~1.5× of V8 C++ native `JSON.parse()` (`0.43 ms`, `305.7 MB/s`) and #1 among pure JS/TS parsers (vs. TOON `1.03 ms`, `smol-toml` `2.12 ms`, `js-yaml` `4.60 ms`, `fast-xml-parser` `9.43 ms`), `$hash` interned workload `0.62 ms` parse / `0.75 ms` stringify, scaling linearly to **200,000 rows (~10 MB) in `116.72 ms` (`72.2 MB/s`)** (streaming heap delta `6.37 MB` with `--expose-gc`).
- **Lossless Fidelity Matrix:** **9/9 PASS** (`null` vs. `~`, Norway problem, reserved words, `"0123"`, `-0`, Unicode/emoji, 6-level nesting, `__proto__` safety, canonical key-order determinism) + verified 100% lossless roundtrip across all 12 datasets.
- **Constrained Decoding & Live LLM Validation (Axis 6-B):** `spec/taut.gbnf` (35 rules, 2,525 B) passes offline Earley CFG verification with 0 ambiguities (`verify:gbnf`, with `v1.0` base verified on upstream `llama.cpp` `b12977` at `63.4 t/s`). In an initial 5-trial single lightweight-model evaluation (`gemini-3.5-flash-lite`, `bench:llm -- --trials=5`, `n=60` read / `n=20` write), TAUT achieved **100.0% syntax validity & 100.0% semantic fidelity (20/20)** on free-form generation (vs. TOON `50.0%` semantic) with **-31.4% fewer write output tokens** (`201` vs. `293`), and used **-46.7% fewer read input tokens** (`81.7%` overall read accuracy `[70.1%, 89.4%]` vs. minified JSON `91.7%` — scoring `44/45 = 97.8%` on non-`$hash` tasks vs. JSON `88.9%`, with all 10 misses concentrated in `$hash`-dense logs; pass `stringify(data, { intern: false })` when prioritizing small-model read accuracy over maximum compression).

## Quick Start

### CLI (`@taut-format/cli`)

```bash
npx @taut-format/cli stats data.json                   # Compare UTF-8 bytes & o200k-estimated tokens (or --tokenizer o200k)
npx @taut-format/cli encode data.json -o data.taut     # Convert JSON (or --from jsonl) -> Canonical TAUT
npx @taut-format/cli decode data.taut --pretty         # Lossless TAUT -> JSON
npx @taut-format/cli format data.taut --check          # Verify Canonical Form in CI
npx @taut-format/cli validate data.taut --quiet        # Strictly validate Spec v1.1 syntax in CI
npx @taut-format/cli patch base.taut delta.taut        # Apply Layer 2 %mode patch onto base
npx @taut-format/cli gbnf schema.json -o schema.gbnf   # Compile JSON Schema -> dedicated TAUT GBNF
```

### MCP Server (`@taut-format/mcp`)

Add to Cursor, Claude Desktop, or Cline (`mcp.json`) for zero-code TAUT compression, recovery, patching, validation, and Schema → GBNF tools:

```json
{
  "mcpServers": {
    "taut": {
      "command": "npx",
      "args": ["-y", "@taut-format/mcp"]
    }
  }
}
```

Browse the 7 MCP tools, check the quality score, or test online via MCP Inspector on [Glama](https://glama.ai/mcp/servers/meowbutlerdev/taut).

### AI / LLM Adapter (`@taut-format/ai`)

```ts
import { createStructuredOutputSpec, decodeTautStream, toPromptContext } from "@taut-format/ai";

// Adaptive Savings Guard compression (falls back to JSON when payload is too small)
const ctx = toPromptContext(rows, { minBytes: 256, minSavingsPct: 10, formatHint: "inline" });

// Schema-locked GBNF + prompt + resilient Dual-Read parser
const spec = createStructuredOutputSpec(userListSchema);
const parsed = spec.parse(modelOutputText);
```

### Python (`taut-format`)

```python
import taut_format as taut

text = taut.stringify({"users": [{"id": 1, "name": "Alice"}, {"id": 2, "name": "Bob"}]})
data = taut.parse_core(text)                 # Strict JSON 1:1 lossless round-trip
rec = taut.recover("@users[id name]\n1 Alice\n")  # Heuristic-free truncation recovery
```

### Rust (`packages/rust/`) & Go (`packages/go/`)

```rust
use taut_format::{from_json, parse_core, recover, ParseOptions, StringifyOptions};

let taut = from_json(r#"{"users":[{"id":1,"name":"Alice"},{"id":2,"name":"Bob"}]}"#, &StringifyOptions::default())?;
let data = parse_core(&taut)?;
let rec = recover("@users[id name]\n1 Alice\n", ParseOptions::default());
```

```go
text, _ := taut.FromJSON(`{"users":[{"id":1,"name":"Alice"},{"id":2,"name":"Bob"}]}`, nil)
data, _ := taut.ParseCore(text)
rec := taut.Recover("@users[id name]\n1 Alice\n", nil)
```

### Monorepo Development

```bash
pnpm install
pnpm build && pnpm test                              # Build packages + 115 conformance vectors + CLI tests + GBNF check + 3,000-case fuzzing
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

- `spec/` — Formal EBNF (`grammar.ebnf`), Constrained Decoding (`taut.gbnf`), edge cases (`EDGE_CASES.md`), and language-agnostic conformance suite (`spec/conformance/`, 115 vectors across `valid`, `invalid`, `roundtrip`, `truncation`, `layer2`)
- `packages/core/` — Zero-dependency `@taut-format/core` (Spec v1.1) parser, canonical serializer, streaming recovery engine, and incremental patch applier
- `packages/schema-gbnf/` — Zero-dependency `@taut-format/schema-gbnf` JSON Schema → dedicated TAUT GBNF compiler (`llama.cpp`, `xgrammar`, `Outlines`)
- `packages/cli/` — Zero-dependency `@taut-format/cli` (`taut` binary: `encode`, `decode`, `format`, `validate`, `patch`, `recover`, `stats`, `gbnf`)
- `packages/mcp/` — Zero-dependency `@taut-format/mcp` (`taut-mcp` stdio MCP server: 7 tools, 2 prompts, Savings Guard `compressToolResult` / `wrapMcpTool` middleware)
- `packages/ai/` — Zero-dependency `@taut-format/ai` framework-agnostic AI/LLM adapter (`toPromptContext`, `parseModelOutput`, `createStructuredOutputSpec`, `decodeTautStream`, `wrapToolExecute`)
- `packages/lsp/` — Zero-dependency `@taut-format/lsp` (`taut-lsp` stdio LSP 3.17 server: diagnostics, canonical formatting, `$hash` hover & go-to-definition, document outline, completions for Zed, Neovim, Helix, Emacs, Sublime Text)
- `packages/python/` — Zero-dependency Python 3.10+ package `taut-format` (115 conformance vectors, streaming parser, 1,700-case fuzzing, PEP 561 typed)
- `packages/swift/` — Zero-dependency Swift 5.9+ SPM package `TautFormat` (115 conformance vectors + RFC 8259 JSON bridge & dual-read)
- `packages/rust/` — Zero-dependency Rust crate `taut-format` (115 conformance vectors, streaming parser, 1,500-case fuzzing, RFC 8259 JSON bridge)
- `packages/go/` — Zero-dependency Go module `taut-format` (115 conformance vectors, streaming parser, 1,500-case fuzzing, RFC 8259 JSON bridge)
- `apps/playground/` — Static Web Playground (`JSON` · `TAUT Canonical` · `Interactive View` + `@.` Truncation Recovery Simulator + `Schema → GBNF` Studio)
- `editors/vscode/` — VS Code / Cursor / Windsurf extension (`taut-format-vscode`: v1.1 TextMate syntax, real-time diagnostics, canonical format on save, `JSON ↔ TAUT` conversion, Interactive Preview)
- `editors/zed/` — Zed editor extension (`zed-taut`: native `zed_extension_api` integration with `@taut-format/lsp`, `.taut` language config, and `tree-sitter-taut` syntax highlighting & outline queries)
- `editors/tree-sitter-taut/` — Zero-conflict Spec v1.1 Tree-sitter grammar (`grammar.js`, generated C parser, 16-case corpus test suite, and highlight/outline/bracket queries)
- `benchmarks/` — Reproducible 4-group × 6-axis benchmark suite and `RESULTS.md`
- `docs/adr/` — Architecture Decision Records (`ADR-0001`–`ADR-0012`)
- `docs/i18n/` — Localized README translations (`README.ko.md`)

### Viewer Ecosystem Roadmap

- [x] **Web Playground Interactive View:** Structured tables, collapsible objects, click-to-edit values synced live to Canonical Form, and `@.` truncation simulator
- [x] **IDE Extension (VS Code / Cursor):** TextMate v1.1 highlighting, real-time diagnostics, canonical formatting on save, `JSON ↔ TAUT` conversion, and side-panel Interactive Preview (`editors/vscode/`)
- [x] **Universal LSP & Zed Extension:** Zero-dependency `@taut-format/lsp` (`taut-lsp`) + native Zed extension (`editors/zed/`) for Zed, Neovim, Helix, Emacs, and Sublime Text
- [ ] **OS Native Preview (macOS Quick Look):** Instant readable preview of `.taut` files directly from Finder

## Community, Contributing & Security

- **Discussions:** Use GitHub Discussions for general Q&A, token-efficiency ideas, inference-engine integration tips, and sharing implementations in other languages (Rust, Python, Go, etc.).
- **Issues & PRs:** Please read [CONTRIBUTING.md](CONTRIBUTING.md) and our [Code of Conduct](CODE_OF_CONDUCT.md) before opening bug reports, spec proposals, or pull requests.
- **Security:** To report security vulnerabilities privately, see [SECURITY.md](SECURITY.md).

## License

[MIT](LICENSE) — Third-party benchmark fixture notices and license texts are located in [`benchmarks/fixtures/THIRD_PARTY_NOTICES.md`](benchmarks/fixtures/THIRD_PARTY_NOTICES.md).
