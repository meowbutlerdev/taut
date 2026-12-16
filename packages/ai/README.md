# `@taut-format/ai`

Zero-dependency, framework-agnostic **AI / LLM adapter** for **TAUT** (*Token-Aligned Unified Text*, Spec v1.1).

Works in **Node.js, Deno, Bun, browsers, and Edge workers** with **Vercel AI SDK, OpenAI, Anthropic, Gemini, `llama.cpp`, Ollama, and vLLM**—with zero third-party SDK dependencies.

## Features

1. **`toPromptContext(value, options?)`** — Compresses structured prompt context to Canonical TAUT only when the **Savings Guard** confirms token savings over minified JSON; omits TAUT hints automatically when falling back to JSON.
2. **`parseModelOutput<T>(rawText, options?)`** — Non-throwing Dual-Read parser with Markdown code-fence stripping, deterministic truncation recovery (`recover()`), and JSON fallback.
3. **`createStructuredOutputSpec<T>(schema, options?)`** — Compiles a JSON Schema into a reusable bundle containing dedicated GBNF (`llama.cpp` / `xgrammar` / `Outlines`), static validation, system prompt, and bound parser.
4. **`decodeTautStream(textStream, options?)`** — Incrementally decodes `AsyncIterable<string>` LLM streams into completed table rows as they arrive.
5. **`wrapToolExecute(fn, options?)`** — Drops into Vercel AI SDK `tool({ execute })` or custom function-calling handlers to auto-compress large JSON tool results.

## Examples

### 1. Adaptive Context Compression (Savings Guard)

```ts
import { toPromptContext } from "@taut-format/ai";

const ctx = toPromptContext(dbRows, {
  minBytes: 256,
  minSavingsPct: 10,
  formatHint: "inline",
  tagName: "inventory",
});

// Use ctx.prompt in your system or user message
console.log(ctx.format, ctx.stats.tokenSavingsPct);
```

### 2. Vercel AI SDK Tool Compression & Streaming

```ts
import { decodeTautStream, wrapToolExecute } from "@taut-format/ai";

const searchTool = {
  description: "Search orders",
  execute: wrapToolExecute(async ({ query }: { query: string }) => {
    return await db.searchOrders(query);
  }, { minBytes: 256, minSavingsPct: 10, formatHint: "inline" }),
};

// Stream rows directly from `result.textStream`
for await (const event of decodeTautStream(result.textStream)) {
  if (event.type === "record") {
    console.log("Row arrived:", event.section, event.value);
  }
}
```

### 3. Schema-Locked Structured Outputs (`llama.cpp` / OpenAI / Gemini)

```ts
import { createStructuredOutputSpec } from "@taut-format/ai";

const spec = createStructuredOutputSpec(userListSchema, {
  instruction: "Extract all users mentioned in the transcript.",
});

// Local llama.cpp constrained decoding:
const llamaBody = { prompt, ...spec.toLlamaCppParams() };

// Parse response with automatic truncation recovery & JSON fallback:
const parsed = spec.parse(modelOutputText);
if (parsed.ok) {
  console.log(parsed.value, parsed.truncated);
}
```

## License

MIT
