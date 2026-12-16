# ADR-0010: Framework-Agnostic AI / LLM Adapter Package (`@taut-format/ai`)

- **Status:** Accepted
- **Date:** 2026-12-16

## Context

While `@taut-format/core`, `@taut-format/schema-gbnf`, and `@taut-format/mcp` provide foundational TAUT parsing, schema-compiled GBNF generation, and Model Context Protocol integration, application developers building directly on **Vercel AI SDK, OpenAI, Anthropic, Gemini, `llama.cpp`, Ollama, or vLLM** still need to write boilerplate glue code for four recurring tasks:
1. Deciding whether a prompt context payload is large/regular enough for TAUT to beat minified JSON without causing token regression.
2. Parsing LLM outputs that may be wrapped in Markdown code fences, fall back to JSON, or truncate mid-generation on `max_tokens`.
3. Bundling a JSON Schema into both a constrained-decoding GBNF grammar and an API-compatible system prompt + parser.
4. Consuming `AsyncIterable<string>` LLM text streams to emit completed TAUT table rows incrementally to a UI.

Adding hard runtime dependencies on third-party AI SDKs would break TAUT's zero-dependency guarantee and introduce version churn. Instead, all four workflows can be delivered as a pure, zero-dependency, runtime-agnostic TypeScript package using structural typing.

## Decision

### 1. Package Scope & Zero-Dependency Policy
- Introduce **`@taut-format/ai`** (`packages/ai/`) under the `@taut-format/*` workspace scope and Lockstep versioning policy.
- External runtime dependencies MUST remain **0**; runtime dependencies are restricted strictly to `@taut-format/core` and `@taut-format/schema-gbnf`.
- Compatible with Node.js, Deno, Bun, browsers, and Edge workers (no `node:*` imports in core runtime modules).

### 2. Five Public Primitives
1. **`toPromptContext(value, options?)`**: Applies the same Savings Guard invariants as ADR-0009 (`minBytes: 256`, `minSavingsPct: 5`, `requireByteSavings: true`, `intern: true`), emits optional `formatHint` (`"none" | "inline" | "guide"`) **only when TAUT is selected**, and optionally wraps output in an XML-style `<tag format="taut|json">...</tag>` block.
2. **`parseModelOutput<T>(rawText, options?)`**: Non-throwing discriminated-union parser (`{ ok: true, format, value, truncated, activeSection } | { ok: false, error }`) supporting Markdown code-fence stripping, strict TAUT parsing, automatic `recover()` truncation recovery (`allowRecovery: true`), and transparent JSON fallback (`allowJsonFallback: true`).
3. **`createStructuredOutputSpec<T>(schema, options?)`**: Compiles a JSON Schema once via `@taut-format/schema-gbnf` and returns `{ schema, gbnf, validation, systemPrompt, parse, recover, toLlamaCppParams }`.
4. **`decodeTautStream(chunks, options?)`**: Async generator wrapping `TautStreamParser` over any `AsyncIterable<string>` (e.g. Vercel AI SDK `textStream`), yielding incremental `{ type: "record", path, value }` events followed by `{ type: "complete", value }` or `{ type: "truncated", value, activeSection }`.
5. **`wrapToolExecute(fn, options?)`**: Framework-agnostic wrapper for LLM tool `execute` handlers that compresses returned JSON objects/arrays via the Savings Guard while passing primitives and non-compressible payloads through cleanly.

## Consequences

- **Zero SDK Lock-In:** Works identically across Vercel AI SDK, OpenAI, Anthropic, Gemini, `llama.cpp`, vLLM, and custom HTTP clients with zero transitive bloat.
- **Aligned Ecosystem Ergonomics:** Shares identical Savings Guard semantics and statistics shape with `@taut-format/mcp`, allowing both packages to ship together as a unified AI & MCP Ecosystem release (`v1.7.0`).
