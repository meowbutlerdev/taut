import { indexTautDocument, type DocumentIndex } from "./documentIndex.js";
import {
  computeCompletion,
  computeDefinition,
  computeDiagnostics,
  computeDocumentSymbols,
  computeFormatting,
  computeHover,
  DEFAULT_LSP_SETTINGS,
  type TautLspSettings,
} from "./features.js";
import {
  encodeLspMessage,
  ErrorCodes,
  LspMessageReader,
  type JsonRpcMessage,
  type JsonRpcNotification,
  type JsonRpcRequest,
  type JsonRpcResponse,
  type Position,
} from "./protocol.js";

export const LSP_VERSION = "1.10.1"; // x-release-please-version

interface OpenDocument {
  readonly uri: string;
  version: number;
  text: string;
  index: DocumentIndex;
}

export interface TautLanguageServerOptions {
  readonly send?: (message: JsonRpcMessage) => void;
  readonly onExit?: (exitCode: number) => void;
}

/**
 * Stateful, zero-dependency LSP 3.17 server for TAUT (.taut).
 */
export class TautLanguageServer {
  private readonly documents = new Map<string, OpenDocument>();
  private settings: TautLspSettings = { ...DEFAULT_LSP_SETTINGS };
  private shutdownRequested = false;
  private readonly sendFn: (message: JsonRpcMessage) => void;
  private readonly onExitFn: (exitCode: number) => void;

  public constructor(options: TautLanguageServerOptions = {}) {
    this.sendFn = options.send ?? (() => {});
    this.onExitFn = options.onExit ?? (() => {});
  }

  public getSettings(): TautLspSettings {
    return this.settings;
  }

  /**
   * Handles a single decoded JSON-RPC 2.0 request or notification.
   * Returns any outgoing responses/notifications emitted by this call (useful for testing).
   */
  public handleMessage(message: JsonRpcMessage): JsonRpcMessage[] {
    const emitted: JsonRpcMessage[] = [];
    const emit = (msg: JsonRpcMessage): void => {
      emitted.push(msg);
      this.sendFn(msg);
    };

    if (!("method" in message)) {
      return emitted;
    }

    const isRequest = "id" in message && message.id !== undefined;

    if (isRequest) {
      const req = message as JsonRpcRequest;
      const response = this.handleRequest(req);
      emit(response);
      return emitted;
    }

    this.handleNotification(message as JsonRpcNotification, emit);
    return emitted;
  }

  private handleRequest(req: JsonRpcRequest): JsonRpcResponse {
    try {
      switch (req.method) {
        case "initialize": {
          const params = req.params as Record<string, unknown> | undefined;
          const initOpts = params?.["initializationOptions"] as Record<string, unknown> | undefined;
          if (initOpts) {
            this.applySettingsObject(initOpts);
          }
          return {
            jsonrpc: "2.0",
            id: req.id,
            result: {
              capabilities: {
                textDocumentSync: {
                  openClose: true,
                  change: 1, // Full sync
                  save: { includeText: true },
                },
                documentFormattingProvider: true,
                hoverProvider: true,
                documentSymbolProvider: true,
                definitionProvider: true,
                completionProvider: {
                  triggerCharacters: ["$", "%", "@"],
                },
              },
              serverInfo: {
                name: "taut-lsp",
                version: LSP_VERSION,
              },
            },
          };
        }

        case "shutdown": {
          this.shutdownRequested = true;
          return { jsonrpc: "2.0", id: req.id, result: null };
        }

        case "textDocument/formatting": {
          const uri = extractTextDocumentUri(req.params);
          const doc = uri ? this.documents.get(uri) : undefined;
          const edits = doc ? computeFormatting(doc.text, this.settings) : [];
          return { jsonrpc: "2.0", id: req.id, result: edits };
        }

        case "textDocument/hover": {
          const uri = extractTextDocumentUri(req.params);
          const pos = extractPosition(req.params);
          const doc = uri ? this.documents.get(uri) : undefined;
          const hover = doc && pos ? computeHover(doc.text, pos, doc.index) : null;
          return { jsonrpc: "2.0", id: req.id, result: hover };
        }

        case "textDocument/documentSymbol": {
          const uri = extractTextDocumentUri(req.params);
          const doc = uri ? this.documents.get(uri) : undefined;
          const symbols = doc ? computeDocumentSymbols(doc.text, doc.index) : [];
          return { jsonrpc: "2.0", id: req.id, result: symbols };
        }

        case "textDocument/definition": {
          const uri = extractTextDocumentUri(req.params);
          const pos = extractPosition(req.params);
          const doc = uri ? this.documents.get(uri) : undefined;
          const loc = doc && uri && pos ? computeDefinition(doc.text, uri, pos, doc.index) : null;
          return { jsonrpc: "2.0", id: req.id, result: loc };
        }

        case "textDocument/completion": {
          const uri = extractTextDocumentUri(req.params);
          const pos = extractPosition(req.params);
          const doc = uri ? this.documents.get(uri) : undefined;
          const items = doc && pos ? computeCompletion(doc.text, pos, doc.index) : [];
          return { jsonrpc: "2.0", id: req.id, result: items };
        }

        default:
          return {
            jsonrpc: "2.0",
            id: req.id,
            error: {
              code: ErrorCodes.MethodNotFound,
              message: `Method not found: ${req.method}`,
            },
          };
      }
    } catch (err) {
      return {
        jsonrpc: "2.0",
        id: req.id,
        error: {
          code: ErrorCodes.InternalError,
          message: err instanceof Error ? err.message : String(err),
        },
      };
    }
  }

  private handleNotification(
    notif: JsonRpcNotification,
    emit: (msg: JsonRpcMessage) => void,
  ): void {
    switch (notif.method) {
      case "initialized":
        return;

      case "exit": {
        this.onExitFn(this.shutdownRequested ? 0 : 1);
        return;
      }

      case "textDocument/didOpen": {
        const params = notif.params as
          | { textDocument?: { uri?: string; version?: number; text?: string } }
          | undefined;
        const td = params?.textDocument;
        if (!td?.uri || typeof td.text !== "string") return;

        const doc: OpenDocument = {
          uri: td.uri,
          version: td.version ?? 0,
          text: td.text,
          index: indexTautDocument(td.text),
        };
        this.documents.set(td.uri, doc);
        this.publishDiagnostics(doc, emit);
        return;
      }

      case "textDocument/didChange": {
        const params = notif.params as
          | {
              textDocument?: { uri?: string; version?: number };
              contentChanges?: Array<{ text?: string }>;
            }
          | undefined;
        const uri = params?.textDocument?.uri;
        const changes = params?.contentChanges;
        if (!uri || !Array.isArray(changes) || changes.length === 0) return;

        const lastChange = changes[changes.length - 1];
        if (typeof lastChange?.text !== "string") return;

        const doc: OpenDocument = {
          uri,
          version: params?.textDocument?.version ?? 0,
          text: lastChange.text,
          index: indexTautDocument(lastChange.text),
        };
        this.documents.set(uri, doc);
        this.publishDiagnostics(doc, emit);
        return;
      }

      case "textDocument/didSave": {
        const params = notif.params as
          | { textDocument?: { uri?: string }; text?: string }
          | undefined;
        const uri = params?.textDocument?.uri;
        if (!uri) return;

        const existing = this.documents.get(uri);
        if (typeof params?.text === "string") {
          const doc: OpenDocument = {
            uri,
            version: existing?.version ?? 0,
            text: params.text,
            index: indexTautDocument(params.text),
          };
          this.documents.set(uri, doc);
          this.publishDiagnostics(doc, emit);
        } else if (existing) {
          this.publishDiagnostics(existing, emit);
        }
        return;
      }

      case "textDocument/didClose": {
        const uri = extractTextDocumentUri(notif.params);
        if (!uri) return;
        this.documents.delete(uri);
        emit({
          jsonrpc: "2.0",
          method: "textDocument/publishDiagnostics",
          params: { uri, diagnostics: [] },
        });
        return;
      }

      case "workspace/didChangeConfiguration": {
        const params = notif.params as { settings?: Record<string, unknown> } | undefined;
        if (params?.settings && typeof params.settings === "object") {
          this.applySettingsObject(params.settings);
          for (const doc of this.documents.values()) {
            this.publishDiagnostics(doc, emit);
          }
        }
        return;
      }

      default:
        return;
    }
  }

  private publishDiagnostics(
    doc: OpenDocument,
    emit: (msg: JsonRpcMessage) => void,
  ): void {
    const diagnostics = computeDiagnostics(doc.text, this.settings);
    emit({
      jsonrpc: "2.0",
      method: "textDocument/publishDiagnostics",
      params: {
        uri: doc.uri,
        version: doc.version,
        diagnostics,
      },
    });
  }

  private applySettingsObject(raw: Record<string, unknown>): void {
    const tautSection =
      (raw["taut"] && typeof raw["taut"] === "object"
        ? (raw["taut"] as Record<string, unknown>)
        : raw) ?? {};

    const formatSection =
      tautSection["format"] && typeof tautSection["format"] === "object"
        ? (tautSection["format"] as Record<string, unknown>)
        : undefined;
    const diagSection =
      tautSection["diagnostics"] && typeof tautSection["diagnostics"] === "object"
        ? (tautSection["diagnostics"] as Record<string, unknown>)
        : undefined;

    const formatIntern =
      typeof formatSection?.["intern"] === "boolean"
        ? formatSection["intern"]
        : typeof tautSection["formatIntern"] === "boolean"
          ? tautSection["formatIntern"]
          : this.settings.formatIntern;

    const coreOnly =
      typeof diagSection?.["coreOnly"] === "boolean"
        ? diagSection["coreOnly"]
        : typeof tautSection["coreOnly"] === "boolean"
          ? tautSection["coreOnly"]
          : this.settings.coreOnly;

    this.settings = { formatIntern, coreOnly };
  }
}

function extractTextDocumentUri(params: unknown): string | undefined {
  if (!params || typeof params !== "object") return undefined;
  const td = (params as Record<string, unknown>)["textDocument"];
  if (!td || typeof td !== "object") return undefined;
  const uri = (td as Record<string, unknown>)["uri"];
  return typeof uri === "string" ? uri : undefined;
}

function extractPosition(params: unknown): Position | undefined {
  if (!params || typeof params !== "object") return undefined;
  const pos = (params as Record<string, unknown>)["position"];
  if (!pos || typeof pos !== "object") return undefined;
  const line = (pos as Record<string, unknown>)["line"];
  const character = (pos as Record<string, unknown>)["character"];
  if (typeof line === "number" && typeof character === "number") {
    return { line, character };
  }
  return undefined;
}

/**
 * Starts the TAUT Language Server over standard input / standard output.
 */
export function startStdioLanguageServer(
  stdin: NodeJS.ReadableStream = process.stdin,
  stdout: NodeJS.WritableStream = process.stdout,
  exitFn: (code: number) => void = (code) => process.exit(code),
): TautLanguageServer {
  const reader = new LspMessageReader();
  const server = new TautLanguageServer({
    send: (msg) => {
      stdout.write(encodeLspMessage(msg));
    },
    onExit: exitFn,
  });

  stdin.on("data", (chunk: Buffer | string) => {
    const buf = typeof chunk === "string" ? Buffer.from(chunk, "utf8") : chunk;
    const messages = reader.push(buf);
    for (const msg of messages) {
      server.handleMessage(msg);
    }
  });

  return server;
}
