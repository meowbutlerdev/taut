# `@taut-format/mcp`

Zero-dependency **Model Context Protocol (MCP)** server and tool-response context compression middleware for **TAUT** (*Token-Aligned Unified Text*, Spec v1.1).

Cut LLM tool-result token overhead by up to **44.7%** on structured tabular payloads with **100% lossless JSON round-trip**, heuristic-free truncation recovery (`@.`), and automatic **Savings Guard** fallback to minified JSON whenever a payload is too small or irregular to benefit.

Browse the 7 MCP tools, check the quality score, or test online via MCP Inspector on [Glama](https://glama.ai/mcp/servers/meowbutlerdev/taut).

## Quick Start (MCP Clients)

### Claude Code (CLI)

```bash
claude mcp add taut -- npx -y @taut-format/mcp
```

### Cursor / Claude Desktop / Cline / Windsurf

Add `@taut-format/mcp` to your `mcp.json` / `claude_desktop_config.json`:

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

### VS Code (`.vscode/mcp.json`)

```json
{
  "servers": {
    "taut": {
      "type": "stdio",
      "command": "npx",
      "args": ["-y", "@taut-format/mcp"]
    }
  }
}
```

## Exposed MCP Tools (Stateless In-Memory, Zero Network/FS Access)

- **`taut_compress_context`**: Adaptively compresses JSON into Canonical TAUT only when the **Savings Guard** confirms token (and byte) savings over minified JSON; falls back to minified JSON otherwise.
- **`taut_encode`**: Losslessly encodes JSON or JSONL (`fromJsonl: true`, optional `rootKey`) into Canonical TAUT.
- **`taut_decode`**: Losslessly decodes TAUT back into JSON (`pretty`, `layer2`, `stripCodeFence`).
- **`taut_recover`**: Recovers partial structured data from truncated LLM TAUT streams.
- **`taut_patch`**: Applies a `%mode patch` document onto a base JSON document.
- **`taut_validate`**: Strictly validates a TAUT document against Core or Layer 2 rules.
- **`taut_schema_to_gbnf`**: Compiles a JSON Schema into a dedicated TAUT GBNF grammar for constrained decoding (`llama.cpp`, `xgrammar`, `Outlines`).

## Built-In MCP Prompts

- **`taut_read_guide`**: Compact (~150-token) reference for reading TAUT documents accurately.
- **`taut_write_guide`**: Compact (~220-token) reference for emitting valid Canonical TAUT documents.

## Programmatic Middleware (Savings Guard)

Wrap any existing MCP server's tool handlers to transparently compress large JSON responses while guaranteeing zero token regression on small or irregular payloads:

```ts
import { compressToolResult, wrapMcpTool } from "@taut-format/mcp";

const compressed = compressToolResult(rows, {
  minBytes: 256,
  minSavingsPct: 5,
  intern: true,
});

if (compressed.format === "taut") {
  console.log(`Saved ${compressed.stats.tokenSavingsPct}% tokens`);
}

const wrappedHandler = wrapMcpTool(existingToolHandler, {
  minBytes: 256,
  minSavingsPct: 10,
});
```

## License

MIT
