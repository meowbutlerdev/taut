import { PassThrough } from "node:stream";
import { describe, expect, it } from "vitest";
import { JSON_RPC_ERROR, startStdioServer, TautMcpServer } from "../src/index.js";

describe("TautMcpServer JSON-RPC 2.0 & MCP protocol", () => {
  it("handles initialize, notifications, ping, tools/list, and prompts/list", () => {
    const server = new TautMcpServer({ serverVersion: "1.6.0" });

    const init = server.handleMessage({
      jsonrpc: "2.0",
      id: 1,
      method: "initialize",
      params: { protocolVersion: "2025-03-26" },
    });
    expect(init).toMatchObject({
      jsonrpc: "2.0",
      id: 1,
      result: {
        protocolVersion: "2025-03-26",
        serverInfo: { name: "@taut-format/mcp", version: "1.6.0" },
      },
    });

    // Notification without id produces no response
    expect(
      server.handleMessage({
        jsonrpc: "2.0",
        method: "notifications/initialized",
      }),
    ).toBeNull();

    const ping = server.handleMessage({ jsonrpc: "2.0", id: 2, method: "ping" });
    expect(ping).toEqual({ jsonrpc: "2.0", id: 2, result: {} });

    const tools = server.handleMessage({ jsonrpc: "2.0", id: 3, method: "tools/list" }) as {
      result: { tools: Array<{ name: string }> };
    };
    expect(tools.result.tools.map((t) => t.name)).toEqual([
      "taut_compress_context",
      "taut_encode",
      "taut_decode",
      "taut_recover",
      "taut_patch",
      "taut_validate",
      "taut_schema_to_gbnf",
    ]);

    const prompts = server.handleMessage({ jsonrpc: "2.0", id: 4, method: "prompts/list" }) as {
      result: { prompts: Array<{ name: string }> };
    };
    expect(prompts.result.prompts.map((p) => p.name)).toEqual([
      "taut_read_guide",
      "taut_write_guide",
    ]);

    const readPrompt = server.handleMessage({
      jsonrpc: "2.0",
      id: 5,
      method: "prompts/get",
      params: { name: "taut_read_guide" },
    }) as { result: { messages: Array<{ content: { text: string } }> } };
    expect(readPrompt.result.messages[0]!.content.text).toContain("TAUT v1.1 Reading Guide");
  });

  it("executes all 7 MCP tools end-to-end", () => {
    const server = new TautMcpServer();

    const sample = {
      users: Array.from({ length: 12 }, (_, i) => ({
        id: i + 1,
        name: `Member_${i + 1}`,
        role: "member",
      })),
    };

    // 1. taut_compress_context
    const compressed = server.handleMessage({
      jsonrpc: "2.0",
      id: 10,
      method: "tools/call",
      params: {
        name: "taut_compress_context",
        arguments: { json: sample, minBytes: 100, minSavingsPct: 10 },
      },
    }) as { result: { content: Array<{ text: string }> } };
    const compressedBody = JSON.parse(compressed.result.content[0]!.text) as {
      format: string;
      content: string;
    };
    expect(compressedBody.format).toBe("taut");

    // 2. taut_encode (JSONL + rootKey)
    const encoded = server.handleMessage({
      jsonrpc: "2.0",
      id: 11,
      method: "tools/call",
      params: {
        name: "taut_encode",
        arguments: {
          json: '{"id":1,"name":"Alice"}\n{"id":2,"name":"Bob"}\n',
          fromJsonl: true,
          rootKey: "rows",
        },
      },
    }) as { result: { content: Array<{ text: string }> } };
    const encodedTaut = encoded.result.content[0]!.text;
    expect(encodedTaut).toContain("@rows[id name]");

    // 3. taut_decode (with stripCodeFence)
    const decoded = server.handleMessage({
      jsonrpc: "2.0",
      id: 12,
      method: "tools/call",
      params: {
        name: "taut_decode",
        arguments: {
          taut: `\`\`\`taut\n${encodedTaut}\`\`\``,
          stripCodeFence: true,
        },
      },
    }) as { result: { content: Array<{ text: string }> } };
    expect(JSON.parse(decoded.result.content[0]!.text)).toEqual({
      rows: [
        { id: 1, name: "Alice" },
        { id: 2, name: "Bob" },
      ],
    });

    // 4. taut_recover (truncated stream)
    const recovered = server.handleMessage({
      jsonrpc: "2.0",
      id: 13,
      method: "tools/call",
      params: {
        name: "taut_recover",
        arguments: { taut: "@rows[id name]\n1 Alice\n2 Bob\n3 Car" },
      },
    }) as { result: { content: Array<{ text: string }> } };
    const recBody = JSON.parse(recovered.result.content[0]!.text) as {
      truncated: boolean;
      value: { rows: Array<{ id: number; name: string }> };
    };
    expect(recBody.truncated).toBe(true);
    expect(recBody.value.rows).toEqual([
      { id: 1, name: "Alice" },
      { id: 2, name: "Bob" },
    ]);

    // 5. taut_patch
    const patched = server.handleMessage({
      jsonrpc: "2.0",
      id: 14,
      method: "tools/call",
      params: {
        name: "taut_patch",
        arguments: {
          baseJson: { count: 1, name: "old" },
          patchTaut: "%mode patch\nname new\n@.\n",
        },
      },
    }) as { result: { content: Array<{ text: string }> } };
    expect(JSON.parse(patched.result.content[0]!.text)).toEqual({
      count: 1,
      name: "new",
    });

    // 6. taut_validate
    const valid = server.handleMessage({
      jsonrpc: "2.0",
      id: 15,
      method: "tools/call",
      params: { name: "taut_validate", arguments: { taut: "a 1\n@.\n" } },
    }) as { result: { content: Array<{ text: string }> } };
    expect(JSON.parse(valid.result.content[0]!.text)).toEqual({
      valid: true,
      mode: "core",
    });

    // 7. taut_schema_to_gbnf
    const gbnf = server.handleMessage({
      jsonrpc: "2.0",
      id: 16,
      method: "tools/call",
      params: {
        name: "taut_schema_to_gbnf",
        arguments: {
          schema: {
            type: "object",
            properties: {
              id: { type: "integer" },
              name: { type: "string" },
            },
            required: ["id", "name"],
          },
        },
      },
    }) as { result: { content: Array<{ text: string }> } };
    const gbnfBody = JSON.parse(gbnf.result.content[0]!.text) as {
      grammar: string;
      validation: { valid: boolean };
    };
    expect(gbnfBody.grammar).toContain("root ::=");
    expect(gbnfBody.validation.valid).toBe(true);
  });

  it("enforces maxInputBytes and returns JSON-RPC errors cleanly", () => {
    const server = new TautMcpServer({ maxInputBytes: 32 });

    const tooLarge = server.handleMessage({
      jsonrpc: "2.0",
      id: 20,
      method: "tools/call",
      params: {
        name: "taut_validate",
        arguments: { taut: "a ".padEnd(64, "x") },
      },
    }) as { error: { code: number } };
    expect(tooLarge.error.code).toBe(JSON_RPC_ERROR.INVALID_PARAMS);

    const parseErr = JSON.parse(server.handleLine("{bad json")!) as {
      error: { code: number };
    };
    expect(parseErr.error.code).toBe(JSON_RPC_ERROR.PARSE_ERROR);
  });

  it("streams newline-delimited JSON-RPC frames over stdio transport", async () => {
    const input = new PassThrough();
    const output = new PassThrough();
    const chunks: string[] = [];
    output.setEncoding("utf8");
    output.on("data", (chunk: string) => chunks.push(chunk));

    startStdioServer({ input, output });

    input.write(`${JSON.stringify({ jsonrpc: "2.0", id: 1, method: "ping" })}\n`);
    input.write(`${JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" })}\n`);
    input.write(`${JSON.stringify({ jsonrpc: "2.0", id: 2, method: "tools/list" })}\n`);
    input.end();

    await new Promise((resolve) => setTimeout(resolve, 20));

    const lines = chunks.join("").trim().split("\n");
    expect(lines).toHaveLength(2);
    expect(JSON.parse(lines[0]!)).toEqual({ jsonrpc: "2.0", id: 1, result: {} });
    expect((JSON.parse(lines[1]!) as { id: number }).id).toBe(2);
  });

  it("rejects oversized stdio lines without unbounded buffering and resumes on next frame", async () => {
    const input = new PassThrough();
    const output = new PassThrough();
    const chunks: string[] = [];
    output.setEncoding("utf8");
    output.on("data", (chunk: string) => chunks.push(chunk));

    startStdioServer({ input, output, maxLineBytes: 128 });

    // Oversized line split across multiple chunks without a newline
    input.write(`{"jsonrpc":"2.0","id":99,"method":"ping","pad":"${"x".repeat(100)}`);
    input.write(`${"y".repeat(100)}"}\n`);
    // Subsequent valid frame must still succeed cleanly
    input.write(`${JSON.stringify({ jsonrpc: "2.0", id: 2, method: "ping" })}\n`);
    input.end();

    await new Promise((resolve) => setTimeout(resolve, 20));

    const lines = chunks.join("").trim().split("\n");
    expect(lines).toHaveLength(2);
    const errRes = JSON.parse(lines[0]!) as { error: { code: number } };
    expect(errRes.error.code).toBe(JSON_RPC_ERROR.INVALID_REQUEST);
    expect(JSON.parse(lines[1]!)).toEqual({ jsonrpc: "2.0", id: 2, result: {} });
  });
});
