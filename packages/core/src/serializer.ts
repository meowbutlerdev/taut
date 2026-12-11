import { buildInternDictionary, utf8ByteLength } from "./hash.js";
import { hasOwn, parseCore } from "./parser.js";
import type {
  JsonArray,
  JsonObject,
  JsonValue,
  StringifyOptions,
  TautMeta,
} from "./types.js";

const BARE_KEY_RE = /^[A-Za-z_][A-Za-z0-9_-]*$/;
const BARE_VALUE_RE = /^[A-Za-z_][A-Za-z0-9_.\-/:]*$/;
const RESERVED_WORDS = new Set(["true", "false", "null"]);

function compareCodepoint(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function isPlainObject(v: JsonValue): v is JsonObject {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

function canUseMultiline(s: string): boolean {
  if (!s.includes("\n")) return false;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    if (c === 13) return false; // CR
    if (c < 0x20 && c !== 10 && c !== 9) return false; // control chars except LF, TAB
  }
  return true;
}

function quoteString(s: string): string {
  return JSON.stringify(s);
}

function formatKey(key: string): string {
  if (BARE_KEY_RE.test(key) && !RESERVED_WORDS.has(key)) {
    return key;
  }
  return quoteString(key);
}

function formatNumber(n: number): string {
  if (!Number.isFinite(n)) {
    throw new TypeError(`TAUT cannot serialize non-finite number: ${String(n)}`);
  }
  return Object.is(n, -0) ? "0" : String(n);
}

function formatScalarValue(
  v: JsonValue,
  dict: Map<string, string>,
): string {
  if (v === null) return "null";
  if (typeof v === "boolean") return v ? "true" : "false";
  if (typeof v === "number") return formatNumber(v);
  if (typeof v === "string") {
    const alias = dict.get(v);
    if (alias !== undefined) {
      return `$${alias}`;
    }
    if (BARE_VALUE_RE.test(v) && !RESERVED_WORDS.has(v)) {
      return v;
    }
    return quoteString(v);
  }
  if (Array.isArray(v)) {
    if (v.length === 0) return "[]";
    return `[${v.map((el) => formatScalarValue(el, dict)).join(" ")}]`;
  }
  // Inline object
  const keys = Object.keys(v).sort(compareCodepoint);
  if (keys.length === 0) return "{}";
  return `{${keys.map((k) => `${formatKey(k)} ${formatScalarValue(v[k]!, dict)}`).join(" ")}}`;
}

function formatMultiline(s: string): string {
  const lines = s.split("\n");
  return `|\n${lines.map((l) => `|${l}`).join("\n")}\n`;
}

function isPrimitive(v: JsonValue): boolean {
  return v === null || typeof v !== "object";
}

function isCompactInlineValue(v: JsonValue): boolean {
  if (v === null || typeof v === "boolean" || typeof v === "number") {
    return true;
  }
  if (typeof v === "string") {
    return !canUseMultiline(v);
  }
  if (Array.isArray(v)) {
    return v.every((el) => isPrimitive(el) && (typeof el !== "string" || !canUseMultiline(el)));
  }
  const keys = Object.keys(v);
  if (keys.length > 4) return false;
  return keys.every((k) => {
    const child = v[k]!;
    return isPrimitive(child) && (typeof child !== "string" || !canUseMultiline(child));
  });
}

function isObjectArray(arr: JsonArray): arr is JsonObject[] {
  return arr.length > 0 && arr.every((el) => isPlainObject(el));
}

function isTableEligible(arr: JsonArray): arr is JsonObject[] {
  if (arr.length < 2) return false;
  const colSet = new Set<string>();
  for (const el of arr) {
    if (!isPlainObject(el)) return false;
    const keys = Object.keys(el);
    if (keys.length === 0) return false;
    for (const k of keys) {
      colSet.add(k);
      if (!isCompactInlineValue(el[k]!)) {
        return false;
      }
    }
  }
  return colSet.size > 0;
}

function collectStringFrequencies(v: JsonValue, counts: Map<string, number>): void {
  if (typeof v === "string") {
    if (!canUseMultiline(v)) {
      counts.set(v, (counts.get(v) ?? 0) + 1);
    }
    return;
  }
  if (typeof v === "number") {
    if (!Number.isFinite(v)) {
      throw new TypeError(`TAUT cannot serialize non-finite number: ${String(v)}`);
    }
    return;
  }
  if (Array.isArray(v)) {
    for (const el of v) {
      collectStringFrequencies(el, counts);
    }
    return;
  }
  if (isPlainObject(v)) {
    for (const k of Object.keys(v)) {
      collectStringFrequencies(v[k]!, counts);
    }
  }
}

function selectInternedStrings(v: JsonValue): {
  readonly stringToId: Map<string, string>;
  readonly entries: Array<readonly [string, string]>;
} {
  const counts = new Map<string, number>();
  collectStringFrequencies(v, counts);

  const candidates: string[] = [];
  for (const [s, freq] of counts.entries()) {
    if (freq < 2) continue;
    const bytes = utf8ByteLength(s);
    // Token-aware break-even: a 4-char Base36 $hash alias costs ~3-4 BPE tokens
    // (~14 UTF-8 bytes of normal text), avoiding token-negative interning on short strings.
    if ((bytes - 14) * freq > bytes + 18) {
      candidates.push(s);
    }
  }

  return buildInternDictionary(candidates);
}

function emitEnvelope(meta: TautMeta, out: string[]): void {
  if (meta.v !== undefined) {
    out.push(`%v ${formatNumber(meta.v)}\n`);
  }
  if (meta.mode !== undefined) {
    out.push(`%mode ${meta.mode}\n`);
  }
  if (meta.count !== undefined) {
    const keys = Object.keys(meta.count).sort(compareCodepoint);
    for (const k of keys) {
      out.push(`%count ${k}=${formatNumber(meta.count[k]!)}\n`);
    }
  }
  if (meta.schema !== undefined) {
    out.push(`%schema ${quoteString(meta.schema)}\n`);
  }
  if (meta.src !== undefined) {
    out.push(`%src ${quoteString(meta.src)}\n`);
  }
}

function emitTable(
  headerPrefix: string,
  rows: readonly JsonObject[],
  dict: Map<string, string>,
  out: string[],
): void {
  const colSet = new Set<string>();
  for (const r of rows) {
    for (const k of Object.keys(r)) {
      colSet.add(k);
    }
  }
  const cols = Array.from(colSet).sort(compareCodepoint);
  out.push(`${headerPrefix}[${cols.map(formatKey).join(" ")}]\n`);

  for (const r of rows) {
    const cells: string[] = [];
    for (const col of cols) {
      if (!hasOwn(r, col)) {
        cells.push("~");
      } else {
        cells.push(formatScalarValue(r[col]!, dict));
      }
    }
    out.push(`${cells.join(" ")}\n`);
  }
}

const MIN_INLINE_OBJECT_PATH_LEN = 16;

function shouldInlineCompactObject(val: JsonObject, childPath: string): boolean {
  return (
    childPath.length >= MIN_INLINE_OBJECT_PATH_LEN &&
    Object.keys(val).length > 0 &&
    isCompactInlineValue(val)
  );
}

function selectHybridTableColumns(
  arr: readonly JsonObject[],
  pathLen: number,
): string[] | null {
  if (arr.length < 2) return null;
  const allKeys = new Set<string>();
  const freq = new Map<string, number>();
  const allCompact = new Map<string, boolean>();

  for (const el of arr) {
    for (const k of Object.keys(el)) {
      allKeys.add(k);
      freq.set(k, (freq.get(k) ?? 0) + 1);
      if (allCompact.get(k) !== false) {
        allCompact.set(k, isCompactInlineValue(el[k]!));
      }
    }
  }

  const minFreq = Math.ceil(arr.length * 0.5);
  const hoisted: string[] = [];
  for (const k of allKeys) {
    if (allCompact.get(k) === true && (freq.get(k) ?? 0) >= minFreq) {
      hoisted.push(k);
    }
  }

  if (hoisted.length < 3) return null;

  const colSet = new Set(hoisted);
  let savedChars = 0;
  let absentCount = 0;
  let resumeCount = 0;

  for (let i = 0; i < arr.length; i++) {
    const el = arr[i]!;
    for (const k of hoisted) {
      if (hasOwn(el, k)) {
        if (i > 0) savedChars += formatKey(k).length + 1;
      } else {
        absentCount++;
      }
    }
    const hasTail = Object.keys(el).some((k) => !colSet.has(k));
    if (hasTail && i < arr.length - 1) {
      resumeCount++;
    }
  }

  const overheadChars = resumeCount * (pathLen + 5) + absentCount * 2;
  if (savedChars <= overheadChars + 16) return null;

  return hoisted.sort(compareCodepoint);
}

function emitHybridTable(
  headerPrefix: string,
  cursorPath: string,
  rows: readonly JsonObject[],
  cols: readonly string[],
  dict: Map<string, string>,
  out: string[],
): void {
  const colSet = new Set(cols);
  out.push(`${headerPrefix}[${cols.map(formatKey).join(" ")}]\n`);
  let inTableMode = true;

  for (const row of rows) {
    if (!inTableMode) {
      out.push(`${headerPrefix}[+]\n`);
      inTableMode = true;
    }

    const cells: string[] = [];
    for (const col of cols) {
      if (!hasOwn(row, col)) {
        cells.push("~");
      } else {
        cells.push(formatScalarValue(row[col]!, dict));
      }
    }
    out.push(`${cells.join(" ")}\n`);

    const tailKeys = Object.keys(row)
      .filter((k) => !colSet.has(k))
      .sort(compareCodepoint);
    if (tailKeys.length === 0) continue;

    const extraDirectKeys: string[] = [];
    const sectionKeys: string[] = [];

    for (const k of tailKeys) {
      const val = row[k]!;
      const childPath = `${cursorPath}.${formatKey(k)}`;
      if (
        isPlainObject(val) &&
        Object.keys(val).length > 0 &&
        !shouldInlineCompactObject(val, childPath)
      ) {
        sectionKeys.push(k);
      } else if (Array.isArray(val) && isObjectArray(val)) {
        sectionKeys.push(k);
      } else {
        extraDirectKeys.push(k);
      }
    }

    if (extraDirectKeys.length > 0) {
      out.push(`${headerPrefix}[.]\n`);
      for (const k of extraDirectKeys) {
        const val = row[k]!;
        if (typeof val === "string" && canUseMultiline(val)) {
          out.push(`${formatKey(k)} ${formatMultiline(val)}`);
        } else {
          out.push(`${formatKey(k)} ${formatScalarValue(val, dict)}\n`);
        }
      }
      inTableMode = false;
    }

    if (sectionKeys.length > 0) {
      for (const k of sectionKeys) {
        const val = row[k]!;
        const childPath = `${cursorPath}.${formatKey(k)}`;
        if (isPlainObject(val)) {
          emitObjectBody(val, childPath, dict, out);
        } else if (Array.isArray(val) && isTableEligible(val)) {
          emitTable(`@${childPath}`, val, dict, out);
        } else if (Array.isArray(val) && isObjectArray(val)) {
          const subCols = selectHybridTableColumns(val, childPath.length);
          if (subCols !== null) {
            emitHybridTable(`@${childPath}`, `${childPath}[]`, val, subCols, dict, out);
          } else {
            for (const subElem of val) {
              out.push(`@${childPath}[]\n`);
              emitCursorElement(subElem, `${childPath}[]`, dict, out);
            }
          }
        }
      }
      inTableMode = false;
    }
  }
}

function emitObjectBody(
  obj: JsonObject,
  pathPrefix: string,
  dict: Map<string, string>,
  out: string[],
): void {
  const keys = Object.keys(obj).sort(compareCodepoint);
  const directKeys: string[] = [];
  const sectionKeys: string[] = [];
  const inlinableCompactKeys: string[] = [];

  for (const k of keys) {
    const val = obj[k]!;
    const seg = formatKey(k);
    const childPath = pathPrefix.length > 0 ? `${pathPrefix}.${seg}` : seg;
    if (isPlainObject(val) && Object.keys(val).length > 0) {
      if (shouldInlineCompactObject(val, childPath)) {
        inlinableCompactKeys.push(k);
      } else {
        sectionKeys.push(k);
      }
    } else if (Array.isArray(val) && isObjectArray(val)) {
      sectionKeys.push(k);
    } else {
      directKeys.push(k);
    }
  }

  // Only inline compact child objects when doing so actually eliminates a @header:
  // if pathPrefix is non-empty, directKeys is empty, and there is only 1 inlinable child,
  // collapsing into `@parent.child` avoids both a redundant `@parent` header and `{}` braces.
  const canInlineChildren =
    pathPrefix.length === 0 ||
    directKeys.length > 0 ||
    inlinableCompactKeys.length >= 2;

  if (canInlineChildren) {
    for (const k of inlinableCompactKeys) {
      directKeys.push(k);
    }
    if (inlinableCompactKeys.length > 0) {
      directKeys.sort(compareCodepoint);
    }
  } else {
    for (const k of inlinableCompactKeys) {
      sectionKeys.push(k);
    }
    if (inlinableCompactKeys.length > 0) {
      sectionKeys.sort(compareCodepoint);
    }
  }

  // Emit section header if pathPrefix is non-empty AND there are direct keys
  if (pathPrefix.length > 0 && directKeys.length > 0) {
    out.push(`@${pathPrefix}\n`);
  }

  for (const k of directKeys) {
    const val = obj[k]!;
    if (typeof val === "string" && canUseMultiline(val)) {
      out.push(`${formatKey(k)} ${formatMultiline(val)}`);
    } else {
      out.push(`${formatKey(k)} ${formatScalarValue(val, dict)}\n`);
    }
  }

  for (const k of sectionKeys) {
    const val = obj[k]!;
    const seg = formatKey(k);
    const childPath = pathPrefix.length > 0 ? `${pathPrefix}.${seg}` : seg;

    if (isPlainObject(val)) {
      emitObjectBody(val, childPath, dict, out);
    } else if (Array.isArray(val) && isTableEligible(val)) {
      emitTable(`@${childPath}`, val, dict, out);
    } else if (Array.isArray(val) && isObjectArray(val)) {
      const hybridCols = selectHybridTableColumns(val, childPath.length);
      if (hybridCols !== null) {
        emitHybridTable(`@${childPath}`, `${childPath}[]`, val, hybridCols, dict, out);
      } else {
        for (const elem of val) {
          out.push(`@${childPath}[]\n`);
          emitCursorElement(elem, `${childPath}[]`, dict, out);
        }
      }
    }
  }
}

function emitCursorElement(
  elem: JsonObject,
  cursorPath: string,
  dict: Map<string, string>,
  out: string[],
): void {
  const keys = Object.keys(elem).sort(compareCodepoint);
  const directKeys: string[] = [];
  const sectionKeys: string[] = [];

  for (const k of keys) {
    const val = elem[k]!;
    const childPath = `${cursorPath}.${formatKey(k)}`;
    if (
      isPlainObject(val) &&
      Object.keys(val).length > 0 &&
      !shouldInlineCompactObject(val, childPath)
    ) {
      sectionKeys.push(k);
    } else if (Array.isArray(val) && isObjectArray(val)) {
      sectionKeys.push(k);
    } else {
      directKeys.push(k);
    }
  }

  for (const k of directKeys) {
    const val = elem[k]!;
    if (typeof val === "string" && canUseMultiline(val)) {
      out.push(`${formatKey(k)} ${formatMultiline(val)}`);
    } else {
      out.push(`${formatKey(k)} ${formatScalarValue(val, dict)}\n`);
    }
  }

  for (const k of sectionKeys) {
    const val = elem[k]!;
    const childPath = `${cursorPath}.${formatKey(k)}`;
    if (isPlainObject(val)) {
      emitObjectBody(val, childPath, dict, out);
    } else if (Array.isArray(val) && isTableEligible(val)) {
      emitTable(`@${childPath}`, val, dict, out);
    } else if (Array.isArray(val) && isObjectArray(val)) {
      const hybridCols = selectHybridTableColumns(val, childPath.length);
      if (hybridCols !== null) {
        emitHybridTable(`@${childPath}`, `${childPath}[]`, val, hybridCols, dict, out);
      } else {
        for (const subElem of val) {
          out.push(`@${childPath}[]\n`);
          emitCursorElement(subElem, `${childPath}[]`, dict, out);
        }
      }
    }
  }
}

/**
 * Serializes any valid JSON value into deterministic TAUT Canonical Form.
 */
export function stringify(
  value: JsonValue,
  options?: StringifyOptions,
): string {
  const enableIntern = options?.intern !== false;
  const { stringToId, entries } = enableIntern
    ? selectInternedStrings(value)
    : { stringToId: new Map<string, string>(), entries: [] as Array<readonly [string, string]> };

  const out: string[] = [];

  if (options?.meta !== undefined) {
    emitEnvelope(options.meta, out);
  }

  for (const [id, strVal] of entries) {
    out.push(`$${id} ${quoteString(strVal)}\n`);
  }

  if (isPlainObject(value)) {
    if (Object.keys(value).length === 0) {
      out.push("@= {}\n");
    } else {
      emitObjectBody(value, "", stringToId, out);
    }
  } else if (Array.isArray(value)) {
    if (value.length === 0) {
      out.push("@= []\n");
    } else if (isTableEligible(value)) {
      emitTable("@", value, stringToId, out);
    } else if (isObjectArray(value)) {
      const hybridCols = selectHybridTableColumns(value, 0);
      if (hybridCols !== null) {
        emitHybridTable("@", "[]", value, hybridCols, stringToId, out);
      } else {
        for (const elem of value) {
          out.push("@[]\n");
          emitCursorElement(elem, "[]", stringToId, out);
        }
      }
    } else {
      out.push(`@= ${formatScalarValue(value, stringToId)}\n`);
    }
  } else if (typeof value === "string" && canUseMultiline(value)) {
    out.push(`@= ${formatMultiline(value)}`);
  } else {
    out.push(`@= ${formatScalarValue(value, stringToId)}\n`);
  }

  out.push("@.\n");
  return out.join("");
}

/**
 * Formats any valid TAUT v1.0 Core document into Canonical Form.
 */
export function format(input: string, options?: StringifyOptions): string {
  return stringify(parseCore(input), options);
}
