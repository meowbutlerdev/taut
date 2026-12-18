export {
  CompletionItemKind,
  DiagnosticSeverity,
  encodeLspMessage,
  ErrorCodes,
  LspMessageReader,
  SymbolKind,
  type CompletionItem,
  type CompletionItemKindValue,
  type Diagnostic,
  type DiagnosticSeverityValue,
  type DocumentSymbol,
  type Hover,
  type JsonRpcError,
  type JsonRpcId,
  type JsonRpcMessage,
  type JsonRpcNotification,
  type JsonRpcRequest,
  type JsonRpcResponse,
  type Location,
  type MarkupContent,
  type Position,
  type Range,
  type SymbolKindValue,
  type TextEdit,
} from "./protocol.js";

export {
  indexTautDocument,
  type BlobReference,
  type DirectiveEntry,
  type DocumentIndex,
  type HashDefinition,
  type HashReference,
  type SectionEntry,
  type SectionKind,
} from "./documentIndex.js";

export {
  computeCompletion,
  computeDefinition,
  computeDiagnostics,
  computeDocumentSymbols,
  computeFormatting,
  computeHover,
  DEFAULT_LSP_SETTINGS,
  type TautLspSettings,
} from "./features.js";

export {
  LSP_VERSION,
  startStdioLanguageServer,
  TautLanguageServer,
  type TautLanguageServerOptions,
} from "./server.js";
