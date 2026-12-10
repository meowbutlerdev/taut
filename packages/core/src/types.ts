export type JsonPrimitive = null | boolean | number | string;
export type JsonArray = JsonValue[];
export type JsonObject = { [key: string]: JsonValue };
export type JsonValue = JsonPrimitive | JsonArray | JsonObject;

export interface TautBlobRef {
  readonly kind: "blob_ref";
  readonly scheme: string;
  readonly id: string;
  readonly params: Record<string, string>;
}

export type TautArray = TautValue[];
export type TautObject = { [key: string]: TautValue };
export type TautValue = JsonPrimitive | TautBlobRef | TautArray | TautObject;

export type TautTypeCode = "i" | "n" | "s" | "b" | "a" | "o";

export interface TautColumnDef {
  readonly name: string;
  readonly isPrimaryKey: boolean;
  readonly typeCode?: TautTypeCode;
  readonly nullable: boolean;
}

export interface TautMeta {
  v?: number;
  mode?: "full" | "patch";
  count?: Record<string, number>;
  schema?: string;
  src?: string;
  [key: string]: unknown;
}

export interface ParseOptions {
  /** When true, strictly enforce Layer 1 Core JSON-only rules (reject & blobs and patch ops). */
  readonly coreOnly?: boolean;
}

export interface ParseResult<T = TautValue> {
  readonly data: T;
  readonly meta: TautMeta;
  readonly truncated: boolean;
  readonly warnings: string[];
}

export interface RecoveryResult<T = TautValue> {
  readonly value: T | null;
  readonly meta: TautMeta;
  readonly truncated: boolean;
  readonly truncatedAt: number | null;
  readonly activeSection: string | null;
  readonly error: Error | null;
}

export interface StringifyOptions {
  /** Enable FNV-1a 64-bit hash-based value interning (default: true). */
  readonly intern?: boolean;
  /** Emit Layer 2 Envelope metadata directives before the body. */
  readonly meta?: TautMeta;
}

export interface StreamRecord {
  readonly section: string | null;
  readonly kind: "kv" | "row" | "root";
  readonly key?: string;
  readonly value: TautValue;
}
