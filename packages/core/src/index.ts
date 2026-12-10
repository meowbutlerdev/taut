export { TautError, type TautErrorCode } from "./errors.js";
export { buildInternDictionary, fnv1a64Base36, utf8ByteLength } from "./hash.js";
export { isBlobRef, parse, parseCore, parseWithRecovery } from "./parser.js";
export { applyPatch } from "./patch.js";
export { recover, TautStreamParser, type StreamParserOptions } from "./recovery.js";
export { format, stringify } from "./serializer.js";
export type {
  JsonArray,
  JsonObject,
  JsonPrimitive,
  JsonValue,
  ParseOptions,
  ParseResult,
  RecoveryResult,
  StreamRecord,
  StringifyOptions,
  TautArray,
  TautBlobRef,
  TautColumnDef,
  TautMeta,
  TautObject,
  TautTypeCode,
  TautValue,
} from "./types.js";
