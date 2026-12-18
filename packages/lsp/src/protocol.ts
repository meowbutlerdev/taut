/**
 * Minimal zero-dependency LSP 3.17 types and Content-Length JSON-RPC 2.0 framer.
 */

export type JsonRpcId = number | string | null;

export interface JsonRpcRequest {
  readonly jsonrpc: "2.0";
  readonly id: JsonRpcId;
  readonly method: string;
  readonly params?: unknown;
}

export interface JsonRpcNotification {
  readonly jsonrpc: "2.0";
  readonly method: string;
  readonly params?: unknown;
}

export interface JsonRpcError {
  readonly code: number;
  readonly message: string;
  readonly data?: unknown;
}

export interface JsonRpcResponse {
  readonly jsonrpc: "2.0";
  readonly id: JsonRpcId;
  readonly result?: unknown;
  readonly error?: JsonRpcError;
}

export type JsonRpcMessage = JsonRpcRequest | JsonRpcNotification | JsonRpcResponse;

export interface Position {
  /** 0-based line index */
  readonly line: number;
  /** 0-based UTF-16 code unit offset on the line */
  readonly character: number;
}

export interface Range {
  readonly start: Position;
  readonly end: Position;
}

export interface Location {
  readonly uri: string;
  readonly range: Range;
}

export interface TextEdit {
  readonly range: Range;
  readonly newText: string;
}

export const DiagnosticSeverity = {
  Error: 1,
  Warning: 2,
  Information: 3,
  Hint: 4,
} as const;

export type DiagnosticSeverityValue =
  (typeof DiagnosticSeverity)[keyof typeof DiagnosticSeverity];

export interface Diagnostic {
  readonly range: Range;
  readonly severity: DiagnosticSeverityValue;
  readonly code?: string;
  readonly source: "taut";
  readonly message: string;
}

export interface MarkupContent {
  readonly kind: "markdown" | "plaintext";
  readonly value: string;
}

export interface Hover {
  readonly contents: MarkupContent;
  readonly range?: Range;
}

export const SymbolKind = {
  Namespace: 3,
  Property: 7,
  Array: 18,
  Object: 19,
  Key: 20,
  Struct: 23,
} as const;

export type SymbolKindValue = (typeof SymbolKind)[keyof typeof SymbolKind];

export interface DocumentSymbol {
  readonly name: string;
  readonly detail?: string;
  readonly kind: SymbolKindValue;
  readonly range: Range;
  readonly selectionRange: Range;
  readonly children?: DocumentSymbol[];
}

export const CompletionItemKind = {
  Keyword: 14,
  Reference: 18,
  Snippet: 15,
  Constant: 21,
} as const;

export type CompletionItemKindValue =
  (typeof CompletionItemKind)[keyof typeof CompletionItemKind];

export interface CompletionItem {
  readonly label: string;
  readonly kind: CompletionItemKindValue;
  readonly detail?: string;
  readonly documentation?: MarkupContent;
  readonly insertText?: string;
}

export const ErrorCodes = {
  ParseError: -32700,
  InvalidRequest: -32600,
  MethodNotFound: -32601,
  InvalidParams: -32602,
  InternalError: -32603,
  ServerNotInitialized: -32002,
} as const;

/**
 * Encodes a JSON-RPC 2.0 message using LSP's Content-Length byte framing.
 */
export function encodeLspMessage(message: JsonRpcMessage): Buffer {
  const json = JSON.stringify(message);
  const body = Buffer.from(json, "utf8");
  const header = Buffer.from(`Content-Length: ${body.length}\r\n\r\n`, "ascii");
  return Buffer.concat([header, body]);
}

const HEADER_DELIMITER = Buffer.from("\r\n\r\n", "ascii");

/**
 * Streaming byte-accurate LSP Content-Length message decoder.
 */
export class LspMessageReader {
  private buffer: Buffer = Buffer.alloc(0);

  /**
   * Feeds a raw chunk of bytes and returns all complete decoded JSON-RPC messages.
   */
  public push(chunk: Buffer | Uint8Array): JsonRpcMessage[] {
    const incoming = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    this.buffer = this.buffer.length === 0 ? incoming : Buffer.concat([this.buffer, incoming]);

    const messages: JsonRpcMessage[] = [];

    while (true) {
      const headerEnd = this.buffer.indexOf(HEADER_DELIMITER);
      if (headerEnd === -1) {
        break;
      }

      const headerStr = this.buffer.subarray(0, headerEnd).toString("ascii");
      const contentLength = parseContentLength(headerStr);
      if (contentLength === null) {
        // Discard malformed header block up to delimiter
        this.buffer = this.buffer.subarray(headerEnd + HEADER_DELIMITER.length);
        continue;
      }

      const bodyStart = headerEnd + HEADER_DELIMITER.length;
      const bodyEnd = bodyStart + contentLength;
      if (this.buffer.length < bodyEnd) {
        break;
      }

      const bodyStr = this.buffer.subarray(bodyStart, bodyEnd).toString("utf8");
      this.buffer = this.buffer.subarray(bodyEnd);

      try {
        const parsed = JSON.parse(bodyStr) as JsonRpcMessage;
        messages.push(parsed);
      } catch {
        // Ignore unparseable JSON frame
      }
    }

    return messages;
  }
}

function parseContentLength(headerBlock: string): number | null {
  const lines = headerBlock.split("\r\n");
  for (const line of lines) {
    const colon = line.indexOf(":");
    if (colon === -1) continue;
    const key = line.slice(0, colon).trim().toLowerCase();
    if (key === "content-length") {
      const value = Number.parseInt(line.slice(colon + 1).trim(), 10);
      if (Number.isFinite(value) && value >= 0) {
        return value;
      }
    }
  }
  return null;
}
