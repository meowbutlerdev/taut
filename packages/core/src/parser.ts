import { TautError, type TautErrorCode } from "./errors.js";
import type {
  JsonValue,
  ParseOptions,
  ParseResult,
  RecoveryResult,
  TautArray,
  TautBlobRef,
  TautColumnDef,
  TautMeta,
  TautObject,
  TautTypeCode,
  TautValue,
} from "./types.js";

export const ABSENT = Symbol("TAUT_ABSENT");

export interface PathSegment {
  readonly key: string;
  readonly cursor: boolean;
}

export type PatchOp =
  | {
      readonly op: "set_kv";
      readonly path: readonly PathSegment[];
      readonly key: string;
      readonly value: TautValue;
    }
  | {
      readonly op: "del_key";
      readonly path: readonly PathSegment[];
      readonly key: string;
    }
  | {
      readonly op: "del_section";
      readonly path: readonly PathSegment[];
    }
  | {
      readonly op: "upsert_row";
      readonly path: readonly PathSegment[];
      readonly columns: readonly TautColumnDef[];
      readonly cells: readonly (TautValue | typeof ABSENT)[];
    }
  | {
      readonly op: "del_row";
      readonly path: readonly PathSegment[];
      readonly pkColumns: readonly string[];
      readonly pkValues: readonly TautValue[];
    };

export interface InternalParseOutput {
  readonly value: TautValue | null;
  readonly meta: TautMeta;
  readonly truncated: boolean;
  readonly truncatedAt: number | null;
  readonly activeSection: string | null;
  readonly warnings: string[];
  readonly patchOps: PatchOp[];
  readonly error: TautError | null;
}

const VALID_TYPE_CODES = new Set<string>(["i", "n", "s", "b", "a", "o"]);
const MAX_NESTING_DEPTH = 128;

export function hasOwn(obj: object, key: string): boolean {
  return Object.prototype.hasOwnProperty.call(obj, key);
}

export function setOwn<T>(obj: Record<string, T>, key: string, value: T): void {
  if (key === "__proto__") {
    Object.defineProperty(obj, key, {
      value,
      enumerable: true,
      writable: true,
      configurable: true,
    });
  } else {
    obj[key] = value;
  }
}

export function isBlobRef(val: unknown): val is TautBlobRef {
  return (
    typeof val === "object" &&
    val !== null &&
    !Array.isArray(val) &&
    (val as Record<string, unknown>)["kind"] === "blob_ref"
  );
}

function isIdentStart(ch: number): boolean {
  return (
    (ch >= 65 && ch <= 90) || // A-Z
    (ch >= 97 && ch <= 122) || // a-z
    ch === 95 // _
  );
}

function isKeyCont(ch: number): boolean {
  return (
    isIdentStart(ch) ||
    (ch >= 48 && ch <= 57) || // 0-9
    ch === 45 // -
  );
}

function isValCont(ch: number): boolean {
  return (
    isKeyCont(ch) ||
    ch === 46 || // .
    ch === 47 || // /
    ch === 58 // :
  );
}

function isBlobIdChar(ch: number): boolean {
  return (
    isKeyCont(ch) ||
    ch === 46 || // .
    ch === 47 // /
  );
}

function isBase36Lower(ch: number): boolean {
  return (ch >= 48 && ch <= 57) || (ch >= 97 && ch <= 122);
}

function isDigit(ch: number): boolean {
  return ch >= 48 && ch <= 57;
}

function isHws(ch: number): boolean {
  return ch === 32 || ch === 9;
}

function isLineEnd(ch: number): boolean {
  return ch === 10 || ch === 13;
}

function formatPathLabel(segs: readonly PathSegment[]): string {
  return segs
    .map((s) => `${s.key}${s.cursor ? "[]" : ""}`)
    .join(".");
}

function validateTypeHint(
  col: TautColumnDef,
  val: TautValue | typeof ABSENT,
): boolean {
  if (col.typeCode === undefined) {
    return true;
  }
  if (val === ABSENT || val === null) {
    return col.nullable;
  }
  switch (col.typeCode) {
    case "i":
      return typeof val === "number" && Number.isInteger(val);
    case "n":
      return typeof val === "number" && Number.isFinite(val);
    case "s":
      return typeof val === "string";
    case "b":
      return typeof val === "boolean";
    case "a":
      return Array.isArray(val);
    case "o":
      return (
        typeof val === "object" &&
        !Array.isArray(val) &&
        !isBlobRef(val)
      );
  }
}

class Scanner {
  private readonly src: string;
  private readonly len: number;
  private readonly coreOnly: boolean;
  private readonly recoverMode: boolean;

  private pos = 0;
  private line = 1;
  private col = 1;
  private inlineDepth = 0;

  private readonly meta: TautMeta = {};
  private readonly dict = new Map<string, string>();
  private readonly warnings: string[] = [];
  private readonly patchOps: PatchOp[] = [];
  private readonly explicitlyOpened = new Set<object>();
  private readonly tableSchemas = new WeakMap<TautArray, TautColumnDef[]>();

  private rootValue: TautValue | null = null;
  private hasRootValue = false;
  private rootKind: "none" | "object" | "array" | "scalar" = "none";

  private phase: "envelope" | "dict" | "body" | "eof" = "envelope";
  private mode: "object" | "table" = "object";
  private activeObject: TautObject | null = null;
  private activeTable: TautArray | null = null;
  private activeColumns: TautColumnDef[] = [];
  private activePath: PathSegment[] = [];
  private activeSection: string | null = null;

  constructor(src: string, coreOnly: boolean, recoverMode: boolean) {
    this.src = src;
    this.len = src.length;
    this.coreOnly = coreOnly;
    this.recoverMode = recoverMode;
  }

  private get isPatchMode(): boolean {
    return this.meta.mode === "patch";
  }

  private fail(code: TautErrorCode, message: string): never {
    throw new TautError(code, message, this.pos, this.line, this.col);
  }

  private peek(): number {
    return this.pos < this.len ? this.src.charCodeAt(this.pos) : -1;
  }

  private advance(): number {
    const ch = this.src.charCodeAt(this.pos++);
    if (ch === 10) {
      this.line++;
      this.col = 1;
    } else {
      this.col++;
    }
    return ch;
  }

  private skipHws(): void {
    while (this.pos < this.len && isHws(this.src.charCodeAt(this.pos))) {
      this.advance();
    }
  }

  private consumeLineEnd(): boolean {
    this.skipHws();
    if (this.pos >= this.len) {
      return false;
    }
    const ch = this.src.charCodeAt(this.pos);
    if (ch === 13) {
      this.advance();
      if (this.pos < this.len && this.src.charCodeAt(this.pos) === 10) {
        this.advance();
      }
      return true;
    }
    if (ch === 10) {
      this.advance();
      return true;
    }
    this.fail("UNEXPECTED_TOKEN", `Expected end of line, got '${String.fromCharCode(ch)}'`);
  }

  private ensureRootObject(): TautObject {
    if (this.rootKind === "none") {
      const obj: TautObject = {};
      this.rootValue = obj;
      this.rootKind = "object";
      this.hasRootValue = true;
      return obj;
    }
    if (this.rootKind !== "object" || this.rootValue === null) {
      this.fail("PATH_CONFLICT", "Cannot mix root object keys/sections with non-object root");
    }
    return this.rootValue as TautObject;
  }

  private ensureRootArray(): TautArray {
    if (this.rootKind === "none") {
      const arr: TautArray = [];
      this.rootValue = arr;
      this.rootKind = "array";
      this.hasRootValue = true;
      return arr;
    }
    if (this.rootKind !== "array" || this.rootValue === null) {
      this.fail("PATH_CONFLICT", "Cannot mix root array with non-array root");
    }
    return this.rootValue as TautArray;
  }

  public run(): InternalParseOutput {
    let sawEofSentinel = false;

    while (this.pos < this.len) {
      const lineStartPos = this.pos;
      this.skipHws();

      if (this.pos >= this.len) {
        break;
      }

      const ch = this.peek();

      // Blank line
      if (isLineEnd(ch)) {
        this.consumeLineEnd();
        continue;
      }

      // Comments strictly forbidden everywhere
      if (ch === 35 /* # */ || ch === 59 /* ; */) {
        return this.handleError(
          new TautError("COMMENTS_FORBIDDEN", "Comments are forbidden in TAUT", this.pos, this.line, this.col),
          lineStartPos,
        );
      }
      if (ch === 47 /* / */ && this.pos + 1 < this.len && this.src.charCodeAt(this.pos + 1) === 47) {
        return this.handleError(
          new TautError("COMMENTS_FORBIDDEN", "Comments are forbidden in TAUT", this.pos, this.line, this.col),
          lineStartPos,
        );
      }

      if (sawEofSentinel) {
        return this.handleError(
          new TautError("TRAILING_CONTENT_AFTER_EOF", "Unexpected content after @. EOF sentinel", this.pos, this.line, this.col),
          lineStartPos,
        );
      }

      try {
        // 1. Envelope directive (%)
        if (ch === 37 /* % */) {
          if (this.phase !== "envelope") {
            this.fail("ENVELOPE_OUT_OF_ORDER", "Envelope directives (%) must appear at the top of the document");
          }
          this.parseEnvelopeLine();
          continue;
        }

        // 2. Dictionary entry ($hash "...") — only before body begins
        if (ch === 36 /* $ */ && (this.phase === "envelope" || this.phase === "dict")) {
          this.phase = "dict";
          this.parseDictLine();
          continue;
        }

        // If '$' appears in body outside table mode, that's DICT_AFTER_BODY
        if (ch === 36 /* $ */ && this.phase === "body" && this.mode !== "table") {
          this.fail("DICT_AFTER_BODY", "Dictionary definitions ($) are not allowed after the body begins");
        }

        // 3. Structural directive (@)
        if (ch === 64 /* @ */) {
          this.phase = "body";
          const isEof = this.parseAtLine();
          if (isEof) {
            sawEofSentinel = true;
            this.phase = "eof";
            this.activeSection = null;
          }
          continue;
        }

        // 4. Body content (object kv_line, patch_del_key, or table_row)
        this.phase = "body";
        if (this.mode === "table") {
          this.parseTableRowOrPatchDelete(lineStartPos);
        } else {
          if (this.activeObject === null && !this.isPatchMode) {
            this.activeObject = this.ensureRootObject();
            this.activePath = [];
          }
          if (ch === 126 /* ~ */) {
            this.parsePatchDeleteKey();
          } else {
            this.parseKvLine();
          }
        }
      } catch (err) {
        if (err instanceof TautError) {
          return this.handleError(err, lineStartPos);
        }
        throw err;
      }
    }

    if (!sawEofSentinel) {
      if (this.recoverMode) {
        return {
          value: this.hasRootValue ? this.rootValue : (this.isPatchMode ? null : {}),
          meta: this.meta,
          truncated: true,
          truncatedAt: this.pos,
          activeSection: this.activeSection,
          warnings: this.warnings,
          patchOps: this.patchOps,
          error: null,
        };
      }
      const err = new TautError(
        "MISSING_EOF_SENTINEL",
        "Document terminated without @. EOF sentinel",
        this.pos,
        this.line,
        this.col,
      );
      return {
        value: null,
        meta: this.meta,
        truncated: true,
        truncatedAt: this.pos,
        activeSection: this.activeSection,
        warnings: this.warnings,
        patchOps: this.patchOps,
        error: err,
      };
    }

    if (!this.hasRootValue) {
      this.rootValue = {};
      this.hasRootValue = true;
    }

    // Verify %count cross-checks if present
    if (this.meta.count !== undefined && this.rootValue !== null && typeof this.rootValue === "object") {
      for (const [countPath, expectedCount] of Object.entries(this.meta.count)) {
        const target = this.lookupCountTarget(countPath);
        if (Array.isArray(target) && target.length !== expectedCount) {
          this.warnings.push(`Count mismatch for '${countPath}': expected ${expectedCount}, got ${target.length}`);
        }
      }
    }

    return {
      value: this.rootValue,
      meta: this.meta,
      truncated: false,
      truncatedAt: null,
      activeSection: null,
      warnings: this.warnings,
      patchOps: this.patchOps,
      error: null,
    };
  }

  private lookupCountTarget(dotPath: string): unknown {
    if (this.rootValue === null || typeof this.rootValue !== "object" || Array.isArray(this.rootValue)) {
      return undefined;
    }
    const parts = dotPath.split(".");
    let cur: unknown = this.rootValue;
    for (const part of parts) {
      if (typeof cur !== "object" || cur === null || Array.isArray(cur)) {
        return undefined;
      }
      cur = (cur as Record<string, unknown>)[part];
    }
    return cur;
  }

  private handleError(err: TautError, lineStartPos: number): InternalParseOutput {
    // In recovery mode, distinguish mid-line EOF truncation from genuine mid-stream syntax errors
    if (this.recoverMode && this.isEofTruncation(err, lineStartPos)) {
      return {
        value: this.hasRootValue ? this.rootValue : {},
        meta: this.meta,
        truncated: true,
        truncatedAt: lineStartPos,
        activeSection: this.activeSection,
        warnings: this.warnings,
        patchOps: this.patchOps,
        error: null,
      };
    }
    return {
      value: null,
      meta: this.meta,
      truncated: false,
      truncatedAt: null,
      activeSection: this.activeSection,
      warnings: this.warnings,
      patchOps: this.patchOps,
      error: err,
    };
  }

  private isEofTruncation(err: TautError, lineStartPos: number): boolean {
    if (
      err.code === "UNTERMINATED_STRING" ||
      err.code === "MISSING_EOF_SENTINEL" ||
      err.code === "UNCLOSED_CONTAINER"
    ) {
      return this.pos >= this.len;
    }
    // Check if there is NO newline anywhere from lineStartPos to end of input
    // (i.e. this line itself was cut off before '\n')
    const restHasNewline =
      this.src.indexOf("\n", lineStartPos) !== -1 ||
      this.src.indexOf("\r", lineStartPos) !== -1;
    if (!restHasNewline && this.pos >= this.len) {
      return true;
    }
    return false;
  }

  private parseEnvelopeLine(): void {
    this.advance(); // '%'
    const directive = this.readBareKey();
    if (!isHws(this.peek())) {
      this.fail("UNEXPECTED_TOKEN", "Expected space after envelope directive");
    }
    this.skipHws();

    if (directive === "count") {
      // path=int
      const start = this.pos;
      while (this.pos < this.len && !isHws(this.peek()) && !isLineEnd(this.peek()) && this.peek() !== 61 /* = */) {
        this.advance();
      }
      const pathStr = this.src.slice(start, this.pos);
      if (this.peek() !== 61 /* = */) {
        this.fail("UNEXPECTED_TOKEN", "Expected '=' in %count directive");
      }
      this.advance(); // '='
      const countVal = this.readNumber();
      if (!Number.isInteger(countVal) || countVal < 0) {
        this.fail("INVALID_NUMBER", "%count expects a non-negative integer");
      }
      if (this.meta.count === undefined) {
        this.meta.count = {};
      }
      setOwn(this.meta.count, pathStr, countVal);
      this.consumeLineEnd();
      return;
    }

    const val = this.readInlineValue();
    this.consumeLineEnd();

    if (directive === "mode") {
      if (val !== "full" && val !== "patch") {
        this.fail("UNEXPECTED_TOKEN", `Invalid %mode value: ${String(val)}`);
      }
      if (this.coreOnly && val === "patch") {
        this.fail("PATCH_OP_IN_FULL_MODE", "%mode patch is not permitted in strict Core mode");
      }
      this.meta.mode = val;
    } else if (directive === "v") {
      if (typeof val !== "number") {
        this.fail("INVALID_NUMBER", "%v expects a number");
      }
      this.meta.v = val;
    } else if (directive === "schema" && typeof val === "string") {
      this.meta.schema = val;
    } else if (directive === "src" && typeof val === "string") {
      this.meta.src = val;
    } else {
      setOwn(this.meta as Record<string, unknown>, directive, val);
    }
  }

  private parseDictLine(): void {
    this.advance(); // '$'
    const hashId = this.readHashId();
    if (this.dict.has(hashId)) {
      this.fail("DUPLICATE_ALIAS", `Duplicate dictionary alias '$${hashId}'`);
    }
    if (!isHws(this.peek())) {
      this.fail("UNEXPECTED_TOKEN", "Expected space after dictionary alias");
    }
    this.skipHws();
    if (this.peek() !== 34 /* " */) {
      this.fail("UNEXPECTED_TOKEN", "Dictionary value must be a quoted string");
    }
    const strVal = this.readQuotedString();
    this.consumeLineEnd();
    this.dict.set(hashId, strVal);
  }

  private parseAtLine(): boolean {
    this.advance(); // '@'
    const next = this.peek();

    // 1. "@." EOF Sentinel
    if (next === 46 /* . */) {
      this.advance(); // '.'
      this.skipHws();
      if (this.pos < this.len) {
        if (isLineEnd(this.peek())) {
          this.consumeLineEnd();
        } else {
          this.fail("TRAILING_CONTENT_AFTER_EOF", "Unexpected token on @. EOF line");
        }
      }
      return true;
    }

    // 2. "@= <value | multiline>" Root scalar/inline value
    if (next === 61 /* = */) {
      this.advance(); // '='
      if (this.hasRootValue) {
        this.fail("PATH_CONFLICT", "@= root value cannot appear after other root entries");
      }
      if (!isHws(this.peek())) {
        this.fail("UNEXPECTED_TOKEN", "Expected space after @=");
      }
      this.skipHws();
      if (this.peek() === 124 /* | */) {
        this.activeSection = "@=";
        const ml = this.readMultiline();
        this.rootValue = ml;
      } else {
        const val = this.readInlineValue();
        this.consumeLineEnd();
        this.rootValue = val;
      }
      this.hasRootValue = true;
      this.rootKind = "scalar";
      this.mode = "object";
      this.activeObject = null;
      return false;
    }

    // 3. "@[...]" Root table, "@[]" Root array cursor, "@[+]" Root table resume, or "@[.]" Root current-row ext
    if (next === 91 /* [ */) {
      const second = this.pos + 1 < this.len ? this.src.charCodeAt(this.pos + 1) : -1;
      const third = this.pos + 2 < this.len ? this.src.charCodeAt(this.pos + 2) : -1;

      if (second === 93 /* ] */) {
        this.advance(); // '['
        this.advance(); // ']'
        if (this.peek() === 46 /* . */) {
          this.advance(); // '.'
          const segs = this.readPath();
          const rootArr = this.ensureRootArray();
          if (rootArr.length === 0) {
            this.fail("EMPTY_CURSOR_TARGET", "Root array cursor '@[]' referenced before any element was appended");
          }
          const lastElem = rootArr[rootArr.length - 1];
          if (typeof lastElem !== "object" || lastElem === null || Array.isArray(lastElem) || isBlobRef(lastElem)) {
            this.fail("PATH_CONFLICT", "Active element of root '@[]' is not an object");
          }
          const after = this.peek();
          if (after === 91 /* [ */) {
            const sub2 = this.pos + 1 < this.len ? this.src.charCodeAt(this.pos + 1) : -1;
            const sub3 = this.pos + 2 < this.len ? this.src.charCodeAt(this.pos + 2) : -1;
            if (sub2 === 43 /* + */ && sub3 === 93 /* ] */) {
              this.advance(); // '['
              this.advance(); // '+'
              this.advance(); // ']'
              this.consumeLineEnd();
              const resumed = this.resolveTableResumeTargetFrom(lastElem as TautObject, segs);
              this.activePath = segs;
              this.activeSection = `[].${formatPathLabel(segs)}`;
              this.mode = "table";
              this.activeTable = resumed.arr;
              this.activeColumns = resumed.cols;
              this.activeObject = null;
              return false;
            }
            if (sub2 === 46 /* . */ && sub3 === 93 /* ] */) {
              this.advance(); // '['
              this.advance(); // '.'
              this.advance(); // ']'
              this.consumeLineEnd();
              this.activePath = segs;
              this.activeSection = `[].${formatPathLabel(segs)}`;
              this.mode = "object";
              this.activeTable = null;
              this.activeObject = this.resolveCurrentElemTargetFrom(lastElem as TautObject, segs);
              return false;
            }
            const cols = this.readTableHeader();
            this.activePath = segs;
            this.activeSection = `[].${formatPathLabel(segs)}`;
            this.mode = "table";
            this.activeColumns = cols;
            this.activeObject = null;
            this.activeTable = this.resolveTableTargetFrom(lastElem as TautObject, segs);
            this.tableSchemas.set(this.activeTable, cols);
            return false;
          }
          this.consumeLineEnd();
          this.activePath = segs;
          this.activeSection = `[].${formatPathLabel(segs)}`;
          this.mode = "object";
          this.activeTable = null;
          this.activeObject = this.resolveObjectOrCursorTargetFrom(lastElem as TautObject, segs);
          return false;
        }
        // "@[]" Root array cursor append
        this.consumeLineEnd();
        const rootArr = this.ensureRootArray();
        const elem: TautObject = {};
        rootArr.push(elem);
        this.mode = "object";
        this.activeObject = elem;
        this.activeTable = null;
        this.activePath = [];
        this.activeSection = "[]";
        return false;
      }

      // "@[+]" Root table resume (v1.1)
      if (second === 43 /* + */ && third === 93 /* ] */) {
        this.advance(); // '['
        this.advance(); // '+'
        this.advance(); // ']'
        this.consumeLineEnd();
        if (this.rootKind !== "array" || this.rootValue === null) {
          this.fail("EMPTY_CURSOR_TARGET", "Root table resume '@[+]' requires an existing root table");
        }
        const rootArr = this.rootValue as TautArray;
        const cols = this.tableSchemas.get(rootArr);
        if (cols === undefined) {
          this.fail("EMPTY_CURSOR_TARGET", "Root table resume '@[+]' referenced before '@[cols]' was declared");
        }
        this.mode = "table";
        this.activeTable = rootArr;
        this.activeColumns = cols;
        this.activeObject = null;
        this.activePath = [];
        this.activeSection = "[]";
        return false;
      }

      // "@[.]" Root current-row extension (v1.1)
      if (second === 46 /* . */ && third === 93 /* ] */) {
        this.advance(); // '['
        this.advance(); // '.'
        this.advance(); // ']'
        this.consumeLineEnd();
        if (this.rootKind !== "array" || this.rootValue === null) {
          this.fail("EMPTY_CURSOR_TARGET", "Root current-row extension '@[.]' requires a non-empty root array");
        }
        const rootArr = this.rootValue as TautArray;
        if (rootArr.length === 0) {
          this.fail("EMPTY_CURSOR_TARGET", "Root current-row extension '@[.]' has no active element");
        }
        const lastElem = rootArr[rootArr.length - 1];
        if (typeof lastElem !== "object" || lastElem === null || Array.isArray(lastElem) || isBlobRef(lastElem)) {
          this.fail("PATH_CONFLICT", "Active element of root array is not an object");
        }
        this.mode = "object";
        this.activeObject = lastElem as TautObject;
        this.activeTable = null;
        this.activePath = [];
        this.activeSection = "[]";
        return false;
      }

      // "@[cols]" Root table
      const cols = this.readTableHeader();
      const rootArr = this.ensureRootArray();
      this.tableSchemas.set(rootArr, cols);
      this.mode = "table";
      this.activeTable = rootArr;
      this.activeObject = null;
      this.activeColumns = cols;
      this.activePath = [];
      this.activeSection = "[]";
      return false;
    }

    // 4. "@path..." Path section, table, array cursor, hybrid resume/ext, or patch section delete
    const segs = this.readPath();
    const after = this.peek();

    // 4a. "@path[cols]", "@path[+]", or "@path[.]"
    if (after === 91 /* [ */) {
      const sub2 = this.pos + 1 < this.len ? this.src.charCodeAt(this.pos + 1) : -1;
      const sub3 = this.pos + 2 < this.len ? this.src.charCodeAt(this.pos + 2) : -1;

      if (sub2 === 43 /* + */ && sub3 === 93 /* ] */) {
        this.advance(); // '['
        this.advance(); // '+'
        this.advance(); // ']'
        this.consumeLineEnd();
        const resumed = this.resolveTableResumeTargetFrom(this.ensureRootObject(), segs);
        this.activePath = segs;
        this.activeSection = formatPathLabel(segs);
        this.mode = "table";
        this.activeTable = resumed.arr;
        this.activeColumns = resumed.cols;
        this.activeObject = null;
        return false;
      }

      if (sub2 === 46 /* . */ && sub3 === 93 /* ] */) {
        this.advance(); // '['
        this.advance(); // '.'
        this.advance(); // ']'
        this.consumeLineEnd();
        this.activePath = segs;
        this.activeSection = formatPathLabel(segs);
        this.mode = "object";
        this.activeTable = null;
        this.activeObject = this.resolveCurrentElemTargetFrom(this.ensureRootObject(), segs);
        return false;
      }

      const cols = this.readTableHeader();
      this.activePath = segs;
      this.activeSection = formatPathLabel(segs);
      this.mode = "table";
      this.activeColumns = cols;
      this.activeObject = null;
      if (this.isPatchMode) {
        this.activeTable = null;
      } else {
        this.activeTable = this.resolveTableTarget(segs);
        this.tableSchemas.set(this.activeTable, cols);
      }
      return false;
    }

    // 4b. "@path ~" Layer 2 Patch section delete
    if (isHws(after)) {
      this.skipHws();
      if (this.peek() === 126 /* ~ */) {
        if (!this.isPatchMode) {
          this.fail("PATCH_OP_IN_FULL_MODE", "Section deletion (@path ~) is only valid in %mode patch");
        }
        this.advance(); // '~'
        this.consumeLineEnd();
        this.patchOps.push({ op: "del_section", path: segs });
        this.mode = "object";
        this.activeObject = null;
        this.activeTable = null;
        this.activePath = segs;
        this.activeSection = formatPathLabel(segs);
        return false;
      }
    }

    // 4c. "@path" or "@path[]" Object / Array-cursor section
    this.consumeLineEnd();
    this.activePath = segs;
    this.activeSection = formatPathLabel(segs);
    this.mode = "object";
    this.activeTable = null;
    if (this.isPatchMode) {
      this.activeObject = null;
    } else {
      this.activeObject = this.resolveObjectOrCursorTarget(segs);
    }
    return false;
  }

  private resolveTableResumeTargetFrom(
    base: TautObject,
    segs: readonly PathSegment[],
  ): { readonly arr: TautArray; readonly cols: TautColumnDef[] } {
    const parent = this.resolveParentObjectFrom(base, segs);
    const last = segs[segs.length - 1]!;
    if (last.cursor) {
      this.fail("INVALID_PATH", "Table resume '[+]' cannot directly follow '[]' cursor without a property name");
    }
    if (!hasOwn(parent, last.key)) {
      this.fail("EMPTY_CURSOR_TARGET", `Table resume '@${formatPathLabel(segs)}[+]' referenced before table was declared`);
    }
    const existing = parent[last.key];
    if (!Array.isArray(existing)) {
      this.fail("PATH_CONFLICT", `Table resume '@${formatPathLabel(segs)}[+]' conflicts with non-array value`);
    }
    const cols = this.tableSchemas.get(existing);
    if (cols === undefined) {
      this.fail("EMPTY_CURSOR_TARGET", `Table resume '@${formatPathLabel(segs)}[+]' requires an existing table schema`);
    }
    return { arr: existing, cols };
  }

  private resolveCurrentElemTargetFrom(
    base: TautObject,
    segs: readonly PathSegment[],
  ): TautObject {
    const parent = this.resolveParentObjectFrom(base, segs);
    const last = segs[segs.length - 1]!;
    if (last.cursor) {
      this.fail("INVALID_PATH", "Current-row extension '[.]' cannot directly follow '[]' cursor without a property name");
    }
    if (!hasOwn(parent, last.key)) {
      this.fail("EMPTY_CURSOR_TARGET", `Current-row extension '@${formatPathLabel(segs)}[.]' referenced before any element was appended`);
    }
    const existing = parent[last.key];
    if (!Array.isArray(existing) || existing.length === 0) {
      this.fail("EMPTY_CURSOR_TARGET", `Current-row extension '@${formatPathLabel(segs)}[.]' has no active element`);
    }
    const lastElem = existing[existing.length - 1];
    if (typeof lastElem !== "object" || lastElem === null || Array.isArray(lastElem) || isBlobRef(lastElem)) {
      this.fail("PATH_CONFLICT", `Active element of '@${formatPathLabel(segs)}' is not an object`);
    }
    return lastElem as TautObject;
  }

  private resolveParentObjectFrom(base: TautObject, segs: readonly PathSegment[]): TautObject {
    let cur = base;
    for (let i = 0; i < segs.length - 1; i++) {
      const seg = segs[i]!;
      if (seg.cursor) {
        if (!hasOwn(cur, seg.key)) {
          this.fail("EMPTY_CURSOR_TARGET", `Array cursor '${seg.key}[]' referenced before any element was appended`);
        }
        const existing = cur[seg.key];
        if (!Array.isArray(existing) || existing.length === 0) {
          this.fail("EMPTY_CURSOR_TARGET", `Array cursor '${seg.key}[]' has no active element`);
        }
        const lastElem = existing[existing.length - 1];
        if (typeof lastElem !== "object" || lastElem === null || Array.isArray(lastElem) || isBlobRef(lastElem)) {
          this.fail("PATH_CONFLICT", `Active element of '${seg.key}[]' is not an object`);
        }
        cur = lastElem as TautObject;
      } else {
        if (!hasOwn(cur, seg.key)) {
          const nextObj: TautObject = {};
          setOwn(cur, seg.key, nextObj);
          cur = nextObj;
        } else {
          const existing = cur[seg.key];
          if (typeof existing !== "object" || existing === null || Array.isArray(existing) || isBlobRef(existing)) {
            this.fail("PATH_CONFLICT", `Path segment '${seg.key}' conflicts with non-object value`);
          }
          cur = existing as TautObject;
        }
      }
    }
    return cur;
  }

  private resolveObjectOrCursorTargetFrom(base: TautObject, segs: readonly PathSegment[]): TautObject {
    const parent = this.resolveParentObjectFrom(base, segs);
    const last = segs[segs.length - 1]!;

    if (last.cursor) {
      let arr: TautArray;
      if (!hasOwn(parent, last.key)) {
        arr = [];
        setOwn(parent, last.key, arr);
      } else {
        const existing = parent[last.key];
        if (!Array.isArray(existing)) {
          this.fail("PATH_CONFLICT", `Path '${last.key}[]' conflicts with non-array value`);
        }
        arr = existing;
      }
      const elem: TautObject = {};
      arr.push(elem);
      this.explicitlyOpened.add(elem);
      return elem;
    }

    if (!hasOwn(parent, last.key)) {
      const obj: TautObject = {};
      setOwn(parent, last.key, obj);
      this.explicitlyOpened.add(obj);
      return obj;
    }

    const existing = parent[last.key];
    if (typeof existing !== "object" || existing === null || Array.isArray(existing) || isBlobRef(existing)) {
      this.fail("PATH_CONFLICT", `Section '@${last.key}' conflicts with existing non-object value`);
    }
    if (this.explicitlyOpened.has(existing)) {
      this.fail("DUPLICATE_KEY", `Duplicate section '@${formatPathLabel(segs)}'`);
    }
    this.explicitlyOpened.add(existing);
    return existing as TautObject;
  }

  private resolveTableTargetFrom(base: TautObject, segs: readonly PathSegment[]): TautArray {
    const parent = this.resolveParentObjectFrom(base, segs);
    const last = segs[segs.length - 1]!;
    if (last.cursor) {
      this.fail("INVALID_PATH", "Table header cannot directly follow '[]' cursor without a property name");
    }
    if (hasOwn(parent, last.key)) {
      this.fail("PATH_CONFLICT", `Table '@${formatPathLabel(segs)}' conflicts with existing property`);
    }
    const arr: TautArray = [];
    setOwn(parent, last.key, arr);
    return arr;
  }

  private resolveObjectOrCursorTarget(segs: readonly PathSegment[]): TautObject {
    return this.resolveObjectOrCursorTargetFrom(this.ensureRootObject(), segs);
  }

  private resolveTableTarget(segs: readonly PathSegment[]): TautArray {
    return this.resolveTableTargetFrom(this.ensureRootObject(), segs);
  }

  private parseKvLine(): void {
    const key = this.readKey();
    if (!isHws(this.peek())) {
      this.fail("UNEXPECTED_TOKEN", `Expected space after key '${key}'`);
    }
    this.skipHws();

    let val: TautValue;
    if (this.peek() === 124 /* | */) {
      const prevSection = this.activeSection;
      this.activeSection = prevSection !== null ? `${prevSection}.${key}` : key;
      val = this.readMultiline();
      if (this.pos < this.len) {
        this.activeSection = prevSection;
      }
    } else {
      val = this.readInlineValue();
      const gotEnd = this.consumeLineEnd();
      if (!gotEnd && this.recoverMode) {
        this.fail("MISSING_EOF_SENTINEL", "Truncated kv_line at EOF");
      }
    }

    if (this.isPatchMode) {
      this.patchOps.push({
        op: "set_kv",
        path: this.activePath,
        key,
        value: val,
      });
      return;
    }

    const target = this.activeObject!;
    if (hasOwn(target, key)) {
      this.fail("DUPLICATE_KEY", `Duplicate key '${key}'`);
    }
    setOwn(target, key, val);
  }

  private parsePatchDeleteKey(): void {
    if (!this.isPatchMode) {
      this.fail("PATCH_OP_IN_FULL_MODE", "Key deletion (~key) is only valid in %mode patch");
    }
    this.advance(); // '~'
    const key = this.readKey();
    this.consumeLineEnd();
    this.patchOps.push({
      op: "del_key",
      path: this.activePath,
      key,
    });
  }

  private parseTableRowOrPatchDelete(lineStartPos: number): void {
    // Check for Layer 2 patch row delete: "~<pk_val>" (no space after '~')
    if (this.isPatchMode && this.peek() === 126 /* ~ */) {
      const nextAfterTilde = this.pos + 1 < this.len ? this.src.charCodeAt(this.pos + 1) : -1;
      if (nextAfterTilde !== -1 && !isHws(nextAfterTilde) && !isLineEnd(nextAfterTilde)) {
        this.advance(); // '~'
        const pkCols = this.activeColumns.filter((c) => c.isPrimaryKey).map((c) => c.name);
        if (pkCols.length === 0) {
          this.fail("INVALID_PATCH_TARGET", "Patch row deletion requires at least one primary key (!) column");
        }
        const pkVals: TautValue[] = [];
        for (let i = 0; i < pkCols.length; i++) {
          if (i > 0) {
            if (!isHws(this.peek())) {
              this.fail("TABLE_CELL_COUNT_MISMATCH", "Expected space between composite PK values");
            }
            this.skipHws();
          }
          pkVals.push(this.readInlineValue());
        }
        this.consumeLineEnd();
        this.patchOps.push({
          op: "del_row",
          path: this.activePath,
          pkColumns: pkCols,
          pkValues: pkVals,
        });
        return;
      }
    }

    const cells: (TautValue | typeof ABSENT)[] = [];
    const colCount = this.activeColumns.length;

    for (let i = 0; i < colCount; i++) {
      if (i > 0) {
        if (!isHws(this.peek())) {
          if (this.pos >= this.len && this.recoverMode) {
            this.fail("MISSING_EOF_SENTINEL", "Truncated table row");
          }
          this.fail(
            "TABLE_CELL_COUNT_MISMATCH",
            `Expected ${colCount} cells in table row, got ${i}`,
          );
        }
        this.skipHws();
        if (this.pos >= this.len || isLineEnd(this.peek())) {
          this.fail(
            "TABLE_CELL_COUNT_MISMATCH",
            `Expected ${colCount} cells in table row, got ${i}`,
          );
        }
      }

      if (this.peek() === 126 /* ~ */) {
        this.advance();
        cells.push(ABSENT);
      } else {
        cells.push(this.readInlineValue());
      }
    }

    this.skipHws();
    if (this.pos < this.len && !isLineEnd(this.peek())) {
      this.fail(
        "TABLE_CELL_COUNT_MISMATCH",
        `Too many cells in table row (expected ${colCount})`,
      );
    }
    const gotNl = this.consumeLineEnd();
    if (!gotNl && this.recoverMode) {
      // Mid-line EOF on the last cell of a table row
      void lineStartPos;
      this.fail("MISSING_EOF_SENTINEL", "Truncated table row without newline");
    }

    // Validate type hints
    for (let i = 0; i < colCount; i++) {
      const col = this.activeColumns[i]!;
      const cellVal = cells[i]!;
      if (!validateTypeHint(col, cellVal)) {
        this.fail(
          "TYPE_HINT_MISMATCH",
          `Column '${col.name}' expects type '${col.typeCode}${col.nullable ? "?" : ""}'`,
        );
      }
    }

    if (this.isPatchMode) {
      this.patchOps.push({
        op: "upsert_row",
        path: this.activePath,
        columns: this.activeColumns,
        cells,
      });
      return;
    }

    const rowObj: TautObject = {};
    for (let i = 0; i < colCount; i++) {
      const col = this.activeColumns[i]!;
      const cellVal = cells[i]!;
      if (cellVal !== ABSENT) {
        setOwn(rowObj, col.name, cellVal);
      }
    }
    this.activeTable!.push(rowObj);
  }

  private readMultiline(): string {
    this.advance(); // '|'
    const gotOpenNl = this.consumeLineEnd();
    if (!gotOpenNl) {
      this.fail("EMPTY_MULTILINE", "Multiline opener '|' must be followed by a newline");
    }

    const lines: string[] = [];
    while (this.pos < this.len) {
      const savedPos = this.pos;
      const savedLine = this.line;
      const savedCol = this.col;

      this.skipHws();
      if (this.pos >= this.len || this.peek() !== 124 /* | */) {
        this.pos = savedPos;
        this.line = savedLine;
        this.col = savedCol;
        break;
      }

      this.advance(); // '|'
      const contentStart = this.pos;
      while (this.pos < this.len && !isLineEnd(this.peek())) {
        this.advance();
      }
      const lineText = this.src.slice(contentStart, this.pos);

      if (this.pos >= this.len) {
        // Cut off mid-multiline without LF
        if (this.recoverMode) {
          // Commit all prior complete lines and let the caller's main loop detect EOF truncation
          if (lines.length > 0) {
            return lines.join("\n");
          }
          this.fail("MISSING_EOF_SENTINEL", "Truncated multiline block");
        }
        this.fail("MISSING_EOF_SENTINEL", "Multiline line missing trailing newline");
      }

      if (this.src.charCodeAt(this.pos) === 13) {
        this.advance();
        if (this.pos < this.len && this.src.charCodeAt(this.pos) === 10) {
          this.advance();
        }
      } else if (this.src.charCodeAt(this.pos) === 10) {
        this.advance();
      }

      lines.push(lineText);
    }

    if (lines.length === 0) {
      this.fail("EMPTY_MULTILINE", "Multiline block must contain at least one '|' line");
    }

    return lines.join("\n");
  }

  private readPath(): PathSegment[] {
    const segs: PathSegment[] = [];
    while (true) {
      const key = this.readKey();
      let cursor = false;
      if (
        this.peek() === 91 /* [ */ &&
        this.pos + 1 < this.len &&
        this.src.charCodeAt(this.pos + 1) === 93 /* ] */
      ) {
        this.advance(); // '['
        this.advance(); // ']'
        cursor = true;
      }
      segs.push({ key, cursor });
      if (this.peek() === 46 /* . */) {
        this.advance();
        continue;
      }
      break;
    }
    return segs;
  }

  private readTableHeader(): TautColumnDef[] {
    this.advance(); // '['
    const cols: TautColumnDef[] = [];
    const seen = new Set<string>();

    this.skipHws();
    if (this.peek() === 93 /* ] */) {
      this.fail("INVALID_TABLE_HEADER", "Table header must declare at least one column");
    }

    while (this.pos < this.len) {
      const name = this.readKey();
      if (seen.has(name)) {
        this.fail("DUPLICATE_COLUMN", `Duplicate column '${name}' in table header`);
      }
      seen.add(name);

      let isPrimaryKey = false;
      if (this.peek() === 33 /* ! */) {
        this.advance();
        isPrimaryKey = true;
      }

      let typeCode: TautTypeCode | undefined;
      let nullable = false;
      if (this.peek() === 58 /* : */) {
        this.advance();
        const tc = String.fromCharCode(this.advance());
        if (!VALID_TYPE_CODES.has(tc)) {
          this.fail("INVALID_TABLE_HEADER", `Unknown type hint ':${tc}'`);
        }
        typeCode = tc as TautTypeCode;
        if (this.peek() === 63 /* ? */) {
          this.advance();
          nullable = true;
        }
      }

      const def: TautColumnDef =
        typeCode !== undefined
          ? { name, isPrimaryKey, typeCode, nullable }
          : { name, isPrimaryKey, nullable };
      cols.push(def);

      if (this.peek() === 93 /* ] */) {
        this.advance();
        break;
      }
      if (!isHws(this.peek())) {
        this.fail("INVALID_TABLE_HEADER", "Expected space or ']' in table header");
      }
      this.skipHws();
      if (this.peek() === 93 /* ] */) {
        this.advance();
        break;
      }
    }

    this.consumeLineEnd();
    return cols;
  }

  private readInlineValue(): TautValue {
    const ch = this.peek();
    if (ch === -1) {
      this.fail("UNEXPECTED_TOKEN", "Unexpected EOF while reading value");
    }
    if (ch === 34 /* " */) {
      return this.readQuotedString();
    }
    if (ch === 45 /* - */ || isDigit(ch)) {
      return this.readNumber();
    }
    if (ch === 91 /* [ */) {
      return this.readInlineArray();
    }
    if (ch === 123 /* { */) {
      return this.readInlineObject();
    }
    if (ch === 36 /* $ */) {
      this.advance();
      const id = this.readHashId();
      const resolved = this.dict.get(id);
      if (resolved === undefined) {
        this.fail("UNDEFINED_ALIAS", `Undefined alias '$${id}'`);
      }
      return resolved;
    }
    if (ch === 38 /* & */) {
      if (this.coreOnly) {
        this.fail("LAYER2_IN_CORE_MODE", "External blob reference (&) is not allowed in strict Core mode");
      }
      return this.readBlobRef();
    }
    if (isIdentStart(ch)) {
      return this.readBareValue();
    }
    if (ch === 43 /* + */ || ch === 46 /* . */) {
      this.fail("INVALID_NUMBER", `Invalid numeric literal starting with '${String.fromCharCode(ch)}'`);
    }
    this.fail("UNEXPECTED_TOKEN", `Unexpected character '${String.fromCharCode(ch)}' at value start`);
  }

  private readInlineArray(): TautArray {
    if (this.inlineDepth >= MAX_NESTING_DEPTH) {
      this.fail("MAX_DEPTH_EXCEEDED", `Maximum inline nesting depth (${MAX_NESTING_DEPTH}) exceeded`);
    }
    this.inlineDepth++;
    try {
      this.advance(); // '['
      const arr: TautArray = [];
      this.skipHws();
      if (this.peek() === 93 /* ] */) {
        this.advance();
        return arr;
      }
      while (true) {
        if (this.pos >= this.len || isLineEnd(this.peek())) {
          this.fail("UNCLOSED_CONTAINER", "Unclosed inline array '['");
        }
        arr.push(this.readInlineValue());
        const next = this.peek();
        if (next === 93 /* ] */) {
          this.advance();
          return arr;
        }
        if (next === 44 /* , */) {
          this.fail("UNEXPECTED_TOKEN", "Commas are not allowed in inline arrays");
        }
        if (!isHws(next)) {
          if (this.pos >= this.len || isLineEnd(next)) {
            this.fail("UNCLOSED_CONTAINER", "Unclosed inline array '['");
          }
          this.fail("UNEXPECTED_TOKEN", `Expected space or ']' in inline array, got '${String.fromCharCode(next)}'`);
        }
        this.skipHws();
        if (this.peek() === 93 /* ] */) {
          this.advance();
          return arr;
        }
      }
    } finally {
      this.inlineDepth--;
    }
  }

  private readInlineObject(): TautObject {
    if (this.inlineDepth >= MAX_NESTING_DEPTH) {
      this.fail("MAX_DEPTH_EXCEEDED", `Maximum inline nesting depth (${MAX_NESTING_DEPTH}) exceeded`);
    }
    this.inlineDepth++;
    try {
      this.advance(); // '{'
      const obj: TautObject = {};
      this.skipHws();
      if (this.peek() === 125 /* } */) {
        this.advance();
        return obj;
      }
      while (true) {
        if (this.pos >= this.len || isLineEnd(this.peek())) {
          this.fail("UNCLOSED_CONTAINER", "Unclosed inline object '{'");
        }
        const key = this.readKey();
        if (!isHws(this.peek())) {
          this.fail("UNEXPECTED_TOKEN", `Expected space after inline object key '${key}'`);
        }
        this.skipHws();
        const val = this.readInlineValue();
        if (hasOwn(obj, key)) {
          this.fail("DUPLICATE_KEY", `Duplicate key '${key}' in inline object`);
        }
        setOwn(obj, key, val);

        const next = this.peek();
        if (next === 125 /* } */) {
          this.advance();
          return obj;
        }
        if (next === 44 /* , */) {
          this.fail("UNEXPECTED_TOKEN", "Commas are not allowed in inline objects");
        }
        if (!isHws(next)) {
          if (this.pos >= this.len || isLineEnd(next)) {
            this.fail("UNCLOSED_CONTAINER", "Unclosed inline object '{'");
          }
          this.fail("UNEXPECTED_TOKEN", `Expected space or '}' in inline object`);
        }
        this.skipHws();
        if (this.peek() === 125 /* } */) {
          this.advance();
          return obj;
        }
      }
    } finally {
      this.inlineDepth--;
    }
  }

  private readBlobRef(): TautBlobRef {
    this.advance(); // '&'
    const scheme = this.readBareKey();
    if (this.peek() !== 58 /* : */) {
      this.fail("INVALID_BLOB_REF", "Expected ':' after blob scheme");
    }
    this.advance(); // ':'
    const idStart = this.pos;
    while (this.pos < this.len && isBlobIdChar(this.peek())) {
      this.advance();
    }
    const id = this.src.slice(idStart, this.pos);
    if (id.length === 0) {
      this.fail("INVALID_BLOB_REF", "Empty blob reference ID");
    }

    const params: Record<string, string> = {};
    while (this.peek() === 59 /* ; */) {
      this.advance(); // ';'
      const pKey = this.readBareKey();
      if (this.peek() !== 61 /* = */) {
        this.fail("INVALID_BLOB_REF", `Expected '=' after blob param '${pKey}'`);
      }
      this.advance(); // '='
      const vStart = this.pos;
      while (this.pos < this.len && isBlobIdChar(this.peek())) {
        this.advance();
      }
      const pVal = this.src.slice(vStart, this.pos);
      if (pVal.length === 0) {
        this.fail("INVALID_BLOB_REF", `Empty value for blob param '${pKey}'`);
      }
      setOwn(params, pKey, pVal);
    }

    return { kind: "blob_ref", scheme, id, params };
  }

  private readKey(): string {
    const ch = this.peek();
    if (ch === 34 /* " */) {
      return this.readQuotedString();
    }
    return this.readBareKey();
  }

  private readBareKey(): string {
    const start = this.pos;
    if (this.pos >= this.len || !isIdentStart(this.peek())) {
      this.fail("UNEXPECTED_TOKEN", "Expected identifier key");
    }
    this.advance();
    while (this.pos < this.len && isKeyCont(this.peek())) {
      this.advance();
    }
    return this.src.slice(start, this.pos);
  }

  private readHashId(): string {
    const start = this.pos;
    while (this.pos < this.len && isBase36Lower(this.peek())) {
      this.advance();
    }
    const id = this.src.slice(start, this.pos);
    // Reject uppercase letters or invalid chars immediately following
    const next = this.peek();
    if (
      id.length < 2 ||
      (next !== -1 && !isHws(next) && !isLineEnd(next) && next !== 93 /* ] */ && next !== 125 /* } */)
    ) {
      this.fail("INVALID_HASH_ID", `Invalid lowercase Base36 hash_id '${id}'`);
    }
    return id;
  }

  private readBareValue(): TautValue {
    const start = this.pos;
    this.advance();
    while (this.pos < this.len && isValCont(this.peek())) {
      this.advance();
    }
    const word = this.src.slice(start, this.pos);
    if (word === "true") return true;
    if (word === "false") return false;
    if (word === "null") return null;
    return word;
  }

  private readNumber(): number {
    const start = this.pos;
    if (this.peek() === 45 /* - */) {
      this.advance();
    }
    const first = this.peek();
    if (first === 48 /* 0 */) {
      this.advance();
      if (isDigit(this.peek())) {
        this.fail("INVALID_NUMBER", "Leading zeros are not allowed in numbers");
      }
    } else if (first >= 49 && first <= 57) {
      this.advance();
      while (isDigit(this.peek())) {
        this.advance();
      }
    } else {
      this.fail("INVALID_NUMBER", "Expected digit in number");
    }

    if (this.peek() === 46 /* . */) {
      this.advance();
      if (!isDigit(this.peek())) {
        this.fail("INVALID_NUMBER", "Expected digit after decimal point");
      }
      while (isDigit(this.peek())) {
        this.advance();
      }
    }

    if (this.peek() === 101 /* e */ || this.peek() === 69 /* E */) {
      this.advance();
      if (this.peek() === 43 /* + */ || this.peek() === 45 /* - */) {
        this.advance();
      }
      if (!isDigit(this.peek())) {
        this.fail("INVALID_NUMBER", "Expected digit in exponent");
      }
      while (isDigit(this.peek())) {
        this.advance();
      }
    }

    const raw = this.src.slice(start, this.pos);
    const num = Number(raw);
    if (!Number.isFinite(num)) {
      this.fail("INVALID_NUMBER", `Number out of finite range: ${raw}`);
    }
    // Normalize -0 to 0 per RFC 8259
    return Object.is(num, -0) ? 0 : num;
  }

  private readQuotedString(): string {
    this.advance(); // opening '"'
    let result = "";
    let chunkStart = this.pos;

    while (this.pos < this.len) {
      const ch = this.src.charCodeAt(this.pos);
      if (ch === 34 /* " */) {
        result += this.src.slice(chunkStart, this.pos);
        this.advance();
        return result;
      }
      if (ch === 92 /* \ */) {
        result += this.src.slice(chunkStart, this.pos);
        this.advance();
        if (this.pos >= this.len) {
          this.fail("UNTERMINATED_STRING", "Unterminated escape in string");
        }
        const esc = this.advance();
        switch (esc) {
          case 34: result += "\""; break;
          case 92: result += "\\"; break;
          case 47: result += "/"; break;
          case 98: result += "\b"; break;
          case 102: result += "\f"; break;
          case 110: result += "\n"; break;
          case 114: result += "\r"; break;
          case 116: result += "\t"; break;
          case 117: {
            if (this.pos + 4 > this.len) {
              this.fail("INVALID_ESCAPE", "Incomplete \\uXXXX escape");
            }
            const hex = this.src.slice(this.pos, this.pos + 4);
            if (!/^[0-9A-Fa-f]{4}$/.test(hex)) {
              this.fail("INVALID_ESCAPE", `Invalid hex escape \\u${hex}`);
            }
            for (let i = 0; i < 4; i++) this.advance();
            result += String.fromCharCode(parseInt(hex, 16));
            break;
          }
          default:
            this.fail("INVALID_ESCAPE", `Invalid escape sequence \\${String.fromCharCode(esc)}`);
        }
        chunkStart = this.pos;
        continue;
      }
      if (ch < 0x20) {
        this.fail("UNESCAPED_CONTROL_CHAR", `Unescaped control character U+${ch.toString(16).padStart(4, "0")}`);
      }
      this.advance();
    }

    this.fail("UNTERMINATED_STRING", "Unterminated quoted string");
  }
}

export function internalParse(
  input: string,
  coreOnly: boolean,
  recoverMode: boolean,
): InternalParseOutput {
  const scanner = new Scanner(input, coreOnly, recoverMode);
  return scanner.run();
}

/**
 * Strict Layer 1 Core parser: returns pure JSON value, rejects Layer 2 & blobs and patch ops,
 * and requires the `@.` EOF sentinel.
 */
export function parseCore(input: string): JsonValue {
  const res = internalParse(input, true, false);
  if (res.error !== null) {
    throw res.error;
  }
  return res.value as JsonValue;
}

/**
 * Full Layer 2 parser: returns `{ data, meta, truncated, warnings }`, supporting `%` Envelope
 * directives, `$hash` interning, and `&` blob references.
 */
export function parse(input: string, options?: ParseOptions): ParseResult {
  const coreOnly = options?.coreOnly === true;
  const res = internalParse(input, coreOnly, false);
  if (res.error !== null) {
    throw res.error;
  }
  return {
    data: res.value as TautValue,
    meta: res.meta,
    truncated: res.truncated,
    warnings: res.warnings,
  };
}

/**
 * Heuristic-free recovery parser for truncated streams.
 */
export function parseWithRecovery(
  input: string,
  options?: ParseOptions,
): RecoveryResult {
  const coreOnly = options?.coreOnly === true;
  const res = internalParse(input, coreOnly, true);
  return {
    value: res.value,
    meta: res.meta,
    truncated: res.truncated,
    truncatedAt: res.truncatedAt,
    activeSection: res.activeSection,
    error: res.error,
  };
}
