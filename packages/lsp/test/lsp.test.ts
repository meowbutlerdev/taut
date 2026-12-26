import { describe, expect, it } from "vitest";
import {
  encodeLspMessage,
  LspMessageReader,
  TautLanguageServer,
  type Diagnostic,
  type DocumentSymbol,
  type Hover,
  type JsonRpcNotification,
  type JsonRpcResponse,
  type Location,
  type TextEdit,
} from "../src/index.js";

const SAMPLE_URI = "file:///workspace/sample.taut";

const VALID_DOC = [
  "%v 1",
  '$a1b2c3d4 "https://api.example.com/v1"',
  "@config",
  "endpoint $a1b2c3d4",
  'title "한글제목"',
  "@users[id!:i name:s endpoint:s?]",
  "1 Alice $a1b2c3d4",
  "2 Bob ~",
  "@.",
  "",
].join("\n");

describe("LSP Content-Length Framing", () => {
  it("handles chunked frames and multi-byte UTF-8 payloads accurately", () => {
    const reader = new LspMessageReader();
    const msg1 = encodeLspMessage({
      jsonrpc: "2.0",
      id: 1,
      method: "textDocument/hover",
      params: { text: "한글 🚀 TAUT" },
    });
    const msg2 = encodeLspMessage({
      jsonrpc: "2.0",
      method: "initialized",
      params: {},
    });
    const combined = Buffer.concat([msg1, msg2]);

    // Split in the middle of a multi-byte UTF-8 sequence
    const partA = combined.subarray(0, 45);
    const partB = combined.subarray(45);

    expect(reader.push(partA)).toEqual([]);
    const decoded = reader.push(partB);
    expect(decoded).toHaveLength(2);
    expect((decoded[0] as { id: number }).id).toBe(1);
    expect((decoded[1] as { method: string }).method).toBe("initialized");
  });
});

describe("TautLanguageServer lifecycle & capabilities", () => {
  it("initializes with full capabilities and shuts down cleanly", () => {
    let exitCode: number | null = null;
    const server = new TautLanguageServer({
      onExit: (code) => {
        exitCode = code;
      },
    });

    const [initRes] = server.handleMessage({
      jsonrpc: "2.0",
      id: 1,
      method: "initialize",
      params: {
        initializationOptions: { taut: { diagnostics: { coreOnly: true } } },
      },
    }) as [JsonRpcResponse];

    expect(initRes.error).toBeUndefined();
    const result = initRes.result as { capabilities: Record<string, unknown>; serverInfo: { name: string } };
    expect(result.serverInfo.name).toBe("taut-lsp");
    expect(result.capabilities.documentFormattingProvider).toBe(true);
    expect(result.capabilities.hoverProvider).toBe(true);
    expect(result.capabilities.documentSymbolProvider).toBe(true);
    expect(result.capabilities.definitionProvider).toBe(true);
    expect(server.getSettings().coreOnly).toBe(true);

    const [shutdownRes] = server.handleMessage({
      jsonrpc: "2.0",
      id: 2,
      method: "shutdown",
    }) as [JsonRpcResponse];
    expect(shutdownRes.result).toBeNull();

    server.handleMessage({ jsonrpc: "2.0", method: "exit" });
    expect(exitCode).toBe(0);
  });

  it("publishes diagnostics on open/change and clears them on close", () => {
    const server = new TautLanguageServer();

    // Missing @. EOF sentinel
    const brokenDoc = "@config\nname Alice\n";
    const [openNotif] = server.handleMessage({
      jsonrpc: "2.0",
      method: "textDocument/didOpen",
      params: {
        textDocument: { uri: SAMPLE_URI, languageId: "taut", version: 1, text: brokenDoc },
      },
    }) as [JsonRpcNotification];

    expect(openNotif.method).toBe("textDocument/publishDiagnostics");
    const openDiags = (openNotif.params as { diagnostics: Diagnostic[] }).diagnostics;
    expect(openDiags).toHaveLength(1);
    expect(openDiags[0]?.code).toBe("MISSING_EOF_SENTINEL");
    expect(openDiags[0]?.message).toContain("@.");

    // Fix document via didChange
    const [changeNotif] = server.handleMessage({
      jsonrpc: "2.0",
      method: "textDocument/didChange",
      params: {
        textDocument: { uri: SAMPLE_URI, version: 2 },
        contentChanges: [{ text: VALID_DOC }],
      },
    }) as [JsonRpcNotification];

    const fixedDiags = (changeNotif.params as { diagnostics: Diagnostic[] }).diagnostics;
    expect(fixedDiags).toEqual([]);

    // Close clears diagnostics
    const [closeNotif] = server.handleMessage({
      jsonrpc: "2.0",
      method: "textDocument/didClose",
      params: { textDocument: { uri: SAMPLE_URI } },
    }) as [JsonRpcNotification];
    expect((closeNotif.params as { diagnostics: Diagnostic[] }).diagnostics).toEqual([]);
  });

  it("formats non-canonical TAUT documents and skips formatting when invalid", () => {
    const server = new TautLanguageServer();
    const unformatted = "z 1\na 2\n@.\n";

    server.handleMessage({
      jsonrpc: "2.0",
      method: "textDocument/didOpen",
      params: { textDocument: { uri: SAMPLE_URI, version: 1, text: unformatted } },
    });

    const [fmtRes] = server.handleMessage({
      jsonrpc: "2.0",
      id: 10,
      method: "textDocument/formatting",
      params: { textDocument: { uri: SAMPLE_URI } },
    }) as [JsonRpcResponse];

    const edits = fmtRes.result as TextEdit[];
    expect(edits).toHaveLength(1);
    expect(edits[0]?.newText).toBe("a 2\nz 1\n@.\n");

    // Syntax error -> safe no-op
    server.handleMessage({
      jsonrpc: "2.0",
      method: "textDocument/didChange",
      params: {
        textDocument: { uri: SAMPLE_URI, version: 2 },
        contentChanges: [{ text: "a 2\n" }],
      },
    });

    const [brokenFmtRes] = server.handleMessage({
      jsonrpc: "2.0",
      id: 11,
      method: "textDocument/formatting",
      params: { textDocument: { uri: SAMPLE_URI } },
    }) as [JsonRpcResponse];
    expect(brokenFmtRes.result).toEqual([]);
  });

  it("provides hover, document symbols, go-to-definition, and completions", () => {
    const server = new TautLanguageServer();
    server.handleMessage({
      jsonrpc: "2.0",
      method: "textDocument/didOpen",
      params: { textDocument: { uri: SAMPLE_URI, version: 1, text: VALID_DOC } },
    });

    // Hover on $a1b2c3d4 reference at line 3 ("endpoint $a1b2c3d4")
    const [hoverRes] = server.handleMessage({
      jsonrpc: "2.0",
      id: 20,
      method: "textDocument/hover",
      params: { textDocument: { uri: SAMPLE_URI }, position: { line: 3, character: 12 } },
    }) as [JsonRpcResponse];
    const hover = hoverRes.result as Hover;
    expect(hover).not.toBeNull();
    expect(hover.contents.value).toContain("https://api.example.com/v1");

    // Hover on @users[id!:i name:s endpoint:s] at line 5
    const [tableHoverRes] = server.handleMessage({
      jsonrpc: "2.0",
      id: 21,
      method: "textDocument/hover",
      params: { textDocument: { uri: SAMPLE_URI }, position: { line: 5, character: 3 } },
    }) as [JsonRpcResponse];
    expect((tableHoverRes.result as Hover).contents.value).toContain("primary key");

    // Go-to-definition from $a1b2c3d4 in table row (line 6: "1 Alice $a1b2c3d4") -> line 1
    const [defRes] = server.handleMessage({
      jsonrpc: "2.0",
      id: 22,
      method: "textDocument/definition",
      params: { textDocument: { uri: SAMPLE_URI }, position: { line: 6, character: 10 } },
    }) as [JsonRpcResponse];
    const loc = defRes.result as Location;
    expect(loc.uri).toBe(SAMPLE_URI);
    expect(loc.range.start.line).toBe(1);

    // Document symbols include %v, $a1b2c3d4, @config, @users[...]
    const [symRes] = server.handleMessage({
      jsonrpc: "2.0",
      id: 23,
      method: "textDocument/documentSymbol",
      params: { textDocument: { uri: SAMPLE_URI } },
    }) as [JsonRpcResponse];
    const symbols = symRes.result as DocumentSymbol[];
    const names = symbols.map((s) => s.name);
    expect(names).toContain("%v");
    expect(names).toContain("$a1b2c3d4");
    expect(names).toContain("@config");
    expect(names).toContain("@users[id!:i name:s endpoint:s?]");

    // Completion when typing "$a"
    const docWithPrefix = VALID_DOC.replace("endpoint $a1b2c3d4", "endpoint $a");
    server.handleMessage({
      jsonrpc: "2.0",
      method: "textDocument/didChange",
      params: {
        textDocument: { uri: SAMPLE_URI, version: 2 },
        contentChanges: [{ text: docWithPrefix }],
      },
    });
    const [compRes] = server.handleMessage({
      jsonrpc: "2.0",
      id: 24,
      method: "textDocument/completion",
      params: { textDocument: { uri: SAMPLE_URI }, position: { line: 3, character: 11 } },
    }) as [JsonRpcResponse];
    const items = compRes.result as Array<{ label: string }>;
    expect(items.some((i) => i.label === "$a1b2c3d4")).toBe(true);
  });

  it("rejects malformed Content-Length, oversized headers, and oversized bodies while recovering", () => {
    const reader = new LspMessageReader({ maxHeaderBytes: 128, maxBodyBytes: 64 });
    const validMsg = { jsonrpc: "2.0", id: 7, method: "ping" };
    const validFrame = encodeLspMessage(validMsg);

    // 1. Trailing garbage in Content-Length must be rejected (not parsed as 10)
    const malformed = Buffer.from("Content-Length: 10abc\r\n\r\n");
    expect(reader.push(malformed)).toEqual([]);

    // 2. Oversized Content-Length body is drained safely
    const hugeBody = Buffer.from(`Content-Length: 100\r\n\r\n${"a".repeat(100)}`);
    expect(reader.push(hugeBody)).toEqual([]);

    // 3. Oversized header without delimiter is discarded without throwing
    const hugeHeader = Buffer.from(`X-Pad: ${"h".repeat(256)}\r\n\r\n`);
    expect(reader.push(hugeHeader)).toEqual([]);

    // 4. Subsequent valid frame is still decoded cleanly
    expect(reader.push(validFrame)).toEqual([validMsg]);
  });
});
