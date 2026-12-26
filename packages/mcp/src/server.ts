import { readFileSync } from "node:fs";
import type { Readable, Writable } from "node:stream";
import { getPromptResult, MCP_PROMPTS } from "./prompts.js";
import {
  DEFAULT_PROTOCOL_VERSION,
  JSON_RPC_ERROR,
  JsonRpcError,
  SUPPORTED_PROTOCOL_VERSIONS,
  type JsonRpcRequest,
  type JsonRpcResponse,
} from "./protocol.js";
import { DEFAULT_MAX_INPUT_BYTES, executeTool, MCP_TOOLS } from "./tools.js";

function readPackageVersion(): string {
  try {
    const pkgUrl = new URL("../package.json", import.meta.url);
    const parsed = JSON.parse(readFileSync(pkgUrl, "utf8")) as { version?: string };
    return parsed.version ?? "0.0.0";
  } catch {
    return "0.0.0";
  }
}

export interface TautMcpServerOptions {
  readonly serverName?: string;
  readonly serverVersion?: string;
  readonly maxInputBytes?: number;
}

export class TautMcpServer {
  private readonly serverName: string;
  private readonly serverVersion: string;
  private readonly maxInputBytes: number;

  constructor(options?: TautMcpServerOptions) {
    this.serverName = options?.serverName ?? "@taut-format/mcp";
    this.serverVersion = options?.serverVersion ?? readPackageVersion();
    this.maxInputBytes = options?.maxInputBytes ?? DEFAULT_MAX_INPUT_BYTES;
  }

  /**
   * Handles a single JSON-RPC 2.0 request object.
   * Returns `null` for notifications (requests without an `id`).
   */
  handleMessage(raw: unknown): JsonRpcResponse | null {
    if (raw === null || typeof raw !== "object" || Array.isArray(raw)) {
      return {
        jsonrpc: "2.0",
        id: null,
        error: {
          code: JSON_RPC_ERROR.INVALID_REQUEST,
          message: "Invalid JSON-RPC request object.",
        },
      };
    }

    const req = raw as Partial<JsonRpcRequest>;
    const hasId = Object.prototype.hasOwnProperty.call(req, "id");
    const id = hasId ? (req.id ?? null) : null;

    if (req.jsonrpc !== "2.0" || typeof req.method !== "string") {
      if (!hasId) return null;
      return {
        jsonrpc: "2.0",
        id,
        error: {
          code: JSON_RPC_ERROR.INVALID_REQUEST,
          message: 'Request must include jsonrpc="2.0" and string method.',
        },
      };
    }

    // Notifications do not receive responses
    if (!hasId) {
      return null;
    }

    try {
      const result = this.dispatch(req.method, req.params);
      return {
        jsonrpc: "2.0",
        id,
        result,
      };
    } catch (err) {
      if (err instanceof JsonRpcError) {
        return {
          jsonrpc: "2.0",
          id,
          error: {
            code: err.code,
            message: err.message,
            ...(err.data !== undefined ? { data: err.data } : {}),
          },
        };
      }
      return {
        jsonrpc: "2.0",
        id,
        error: {
          code: JSON_RPC_ERROR.INTERNAL_ERROR,
          message: err instanceof Error ? err.message : String(err),
        },
      };
    }
  }

  private dispatch(method: string, params?: Record<string, unknown>): unknown {
    switch (method) {
      case "initialize": {
        const clientVersion =
          typeof params?.protocolVersion === "string" ? params.protocolVersion : undefined;
        const protocolVersion =
          clientVersion &&
          (SUPPORTED_PROTOCOL_VERSIONS as readonly string[]).includes(clientVersion)
            ? clientVersion
            : DEFAULT_PROTOCOL_VERSION;
        return {
          protocolVersion,
          capabilities: {
            tools: {},
            prompts: {},
          },
          serverInfo: {
            name: this.serverName,
            version: this.serverVersion,
          },
        };
      }

      case "ping":
        return {};

      case "tools/list":
        return { tools: MCP_TOOLS };

      case "tools/call": {
        const toolName = params?.name;
        if (typeof toolName !== "string" || toolName.length === 0) {
          throw new JsonRpcError(
            JSON_RPC_ERROR.INVALID_PARAMS,
            'tools/call requires a non-empty string "name".',
          );
        }
        const toolArgs =
          params?.arguments !== undefined &&
          typeof params.arguments === "object" &&
          params.arguments !== null &&
          !Array.isArray(params.arguments)
            ? (params.arguments as Record<string, unknown>)
            : undefined;
        return executeTool(toolName, toolArgs, { maxInputBytes: this.maxInputBytes });
      }

      case "prompts/list":
        return { prompts: MCP_PROMPTS };

      case "prompts/get": {
        const promptName = params?.name;
        if (typeof promptName !== "string" || promptName.length === 0) {
          throw new JsonRpcError(
            JSON_RPC_ERROR.INVALID_PARAMS,
            'prompts/get requires a non-empty string "name".',
          );
        }
        const prompt = getPromptResult(promptName);
        if (!prompt) {
          throw new JsonRpcError(
            JSON_RPC_ERROR.INVALID_PARAMS,
            `Unknown prompt: "${promptName}"`,
          );
        }
        return prompt;
      }

      default:
        throw new JsonRpcError(
          JSON_RPC_ERROR.METHOD_NOT_FOUND,
          `Method not found: "${method}"`,
        );
    }
  }

  /**
   * Processes a raw JSON-RPC line and returns a serialized JSON-RPC response line (or null).
   */
  handleLine(line: string): string | null {
    const trimmed = line.trim();
    if (trimmed.length === 0) {
      return null;
    }
    let parsed: unknown;
    try {
      parsed = JSON.parse(trimmed);
    } catch (err) {
      const response: JsonRpcResponse = {
        jsonrpc: "2.0",
        id: null,
        error: {
          code: JSON_RPC_ERROR.PARSE_ERROR,
          message: `Parse error: ${err instanceof Error ? err.message : String(err)}`,
        },
      };
      return JSON.stringify(response);
    }

    const response = this.handleMessage(parsed);
    return response ? JSON.stringify(response) : null;
  }
}

export interface StdioTransportOptions extends TautMcpServerOptions {
  readonly input?: Readable;
  readonly output?: Writable;
  readonly maxLineBytes?: number;
}

/**
 * Starts the TAUT MCP server on newline-delimited stdio streams.
 */
export function startStdioServer(options?: StdioTransportOptions): TautMcpServer {
  const server = new TautMcpServer(options);
  const input = options?.input ?? process.stdin;
  const output = options?.output ?? process.stdout;
  const maxLineBytes =
    options?.maxLineBytes ?? (options?.maxInputBytes ?? DEFAULT_MAX_INPUT_BYTES) + 65_536;

  let buffer = "";
  let discardingOversizedLine = false;
  input.setEncoding("utf8");

  const emitOversizedError = (): void => {
    const response: JsonRpcResponse = {
      jsonrpc: "2.0",
      id: null,
      error: {
        code: JSON_RPC_ERROR.INVALID_REQUEST,
        message: `JSON-RPC message exceeds maximum line size of ${maxLineBytes} bytes.`,
      },
    };
    output.write(`${JSON.stringify(response)}\n`);
  };

  const processBuffer = (flush: boolean): void => {
    while (true) {
      const nl = buffer.indexOf("\n");
      if (nl === -1) break;
      const line = buffer.slice(0, nl);
      buffer = buffer.slice(nl + 1);
      if (discardingOversizedLine) {
        discardingOversizedLine = false;
        continue;
      }
      if (Buffer.byteLength(line, "utf8") > maxLineBytes) {
        emitOversizedError();
        continue;
      }
      const reply = server.handleLine(line);
      if (reply !== null) {
        output.write(`${reply}\n`);
      }
    }

    if (!discardingOversizedLine && Buffer.byteLength(buffer, "utf8") > maxLineBytes) {
      buffer = "";
      discardingOversizedLine = true;
      emitOversizedError();
      return;
    }

    if (flush && !discardingOversizedLine && buffer.trim().length > 0) {
      const reply = server.handleLine(buffer);
      buffer = "";
      if (reply !== null) {
        output.write(`${reply}\n`);
      }
    }
  };

  input.on("data", (chunk: string) => {
    if (discardingOversizedLine) {
      const nl = chunk.indexOf("\n");
      if (nl === -1) {
        return;
      }
      discardingOversizedLine = false;
      buffer = chunk.slice(nl + 1);
      processBuffer(false);
      return;
    }
    buffer += chunk;
    processBuffer(false);
  });

  input.on("end", () => {
    processBuffer(true);
  });

  return server;
}
