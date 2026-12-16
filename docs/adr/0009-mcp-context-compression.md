# ADR-0009: Zero-Dependency MCP Context Compression Server & Middleware (`@taut-format/mcp`)

- **Status:** Accepted
- **Date:** 2026-12-16

## Context

TAUT (`Spec v1.1`) achieves substantial LLM token reductions on structured, tabular, and repetitive payloads while maintaining 1:1 lossless JSON round-trip fidelity, deterministic canonical formatting, and truncation recovery. However, individual developers and AI-agent users (Cursor, Claude Desktop, Cline, Windsurf, Gemini CLI) need a **zero-code adoption wedge** to immediately benefit from TAUT inside live agent sessions without rewriting existing applications.

At the same time, benchmarks on heterogeneous real-world JSON payloads show that small or highly irregular JSON objects may yield marginal or negative savings compared to minified JSON (`JSON.stringify`). Blindly converting every payload to TAUT risks token regression on tiny objects.

Therefore, TAUT needs an official Model Context Protocol (MCP) integration that:
1. Runs out of the box over stdio (`npx -y @taut-format/mcp`) with zero external runtime dependencies.
2. Exposes stateless, in-memory TAUT conversion, compression, recovery, patching, validation, and Schema-to-GBNF tools plus compact LLM reading/writing prompts.
3. Exports a **Savings Guard** middleware API (`compressToolResult`, `wrapMcpTool`) so existing MCP servers automatically compress tool responses to TAUT **only when verified byte/token savings exceed a configurable threshold**, transparently falling back to minified JSON otherwise.

## Decision

### 1. Package Scope & Zero-Dependency Policy
- Introduce **`@taut-format/mcp`** (`packages/mcp/`, binary `taut-mcp`) under the `@taut-format/*` workspace scope and Lockstep versioning policy.
- External runtime dependencies MUST remain **0**; runtime dependencies are restricted strictly to `@taut-format/core` and `@taut-format/schema-gbnf`.
- Implement newline-delimited JSON-RPC 2.0 over stdio directly using Node.js standard streams (`process.stdin` / `process.stdout` / `process.stderr`), supporting MCP protocol versions `2024-11-05` and `2025-03-26`.

### 2. Stateless In-Memory Security Boundary
- All MCP tools MUST operate purely on in-memory arguments with **no filesystem read/write or network access**, eliminating sandbox and path-traversal attack surfaces.
- Enforce a configurable `maxInputBytes` guard (default `10 MiB`), returning JSON-RPC `-32602` (`Invalid params`) when exceeded.
- Strictly separate channels: `stdout` carries **only** JSON-RPC 2.0 frames; all diagnostics and startup/error logs MUST go to `stderr`.

### 3. MCP Surface (7 Tools + 2 Prompts)
- **Tools:**
  1. `taut_compress_context`: Adaptive JSON → TAUT compression guarded by `minBytes` (default `256`) and `minSavingsPct` (default `5`), returning `{ format, content, stats }`.
  2. `taut_encode`: Lossless JSON or JSONL (`fromJsonl: true`, optional `rootKey`) → Canonical TAUT encoding.
  3. `taut_decode`: Lossless TAUT → JSON decoding (`pretty`, `layer2`, optional `stripCodeFence`).
  4. `taut_recover`: Streaming truncation recovery via `recover()`, returning partial value, `truncated`, `truncatedAt`, and `activeSection`.
  5. `taut_patch`: Applies a `%mode patch` document onto a base JSON document via `applyPatch()`.
  6. `taut_validate`: Strict Spec v1.1 conformance check (`core` or `layer2`).
  7. `taut_schema_to_gbnf`: Compiles JSON Schema (Draft 2020-12 / Draft-07) into a dedicated TAUT GBNF grammar via `@taut-format/schema-gbnf` with static validation report.
- **Prompts:**
  1. `taut_read_guide`: Compact (~150-token) reference for accurately reading TAUT tables, `~` vs `null`, `$hash` interning, and hybrid sub-sections.
  2. `taut_write_guide`: Compact (~220-token) reference for emitting valid Canonical TAUT with LL(1) quoting safety and `@.` EOF termination.

### 4. Programmatic Middleware API (`compressToolResult` & `wrapMcpTool`)
```ts
export function compressToolResult(
  value: JsonValue,
  options?: CompressContextOptions,
): CompressedContextResult;

export function wrapMcpTool<TArgs, TResult extends McpToolCallResult>(
  handler: (args: TArgs) => Promise<TResult> | TResult,
  options?: CompressContextOptions,
): (args: TArgs) => Promise<TResult>;
```
- **Savings Guard invariant:** `compressToolResult()` computes both UTF-8 bytes and calibrated `o200k_base` estimated tokens for `JSON.stringify(value)` vs `stringify(value)`. It emits TAUT if and only if:
  - `jsonBytes >= minBytes` (default `256`), AND
  - `tokenSavingsPct >= minSavingsPct` (default `5%`) AND `tautBytes < jsonBytes` (when `requireByteSavings` is `true`, default `true`).
- Otherwise, it emits minified JSON untouched (`format: "json"`), guaranteeing non-negative compression on every payload.

## Consequences

- **Zero-Code Adoption:** Any MCP-compatible agent client can connect `@taut-format/mcp` via a single `mcp.json` entry.
- **Zero Token Regression:** The Savings Guard ensures TAUT is applied only where it demonstrably saves tokens and bytes.
- **Foundation for `@taut-format/ai`:** The tested `compressToolResult`, token estimator, and resilient code-fence decoder can be reused directly in future AI SDK adapters.
