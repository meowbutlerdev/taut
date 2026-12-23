/**
 * TAUT lexical formatting & GBNF literal/primitive rule builders.
 */

import type { JsonSchemaValue } from "./types.js";

const BARE_KEY_RE = /^[A-Za-z_][A-Za-z0-9_-]*$/;
const BARE_VALUE_RE = /^[A-Za-z_][A-Za-z0-9_.\-/:]*$/;
const RESERVED_WORDS = new Set(["true", "false", "null"]);

export function compareCodepoint(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/**
 * Formats a TAUT object key in Canonical Form (bare if valid non-reserved identifier,
 * otherwise RFC 8259 JSON quoted string).
 */
export function formatTautKey(key: string): string {
  if (BARE_KEY_RE.test(key) && !RESERVED_WORDS.has(key)) {
    return key;
  }
  return JSON.stringify(key);
}

/**
 * Formats any JSON scalar/inline value into its exact TAUT Canonical scalar representation.
 */
export function formatTautScalar(value: JsonSchemaValue): string {
  if (value === null) return "null";
  if (typeof value === "boolean") return value ? "true" : "false";
  if (typeof value === "number") {
    if (!Number.isFinite(value)) {
      throw new TypeError(`Non-finite number in JSON Schema enum/const: ${String(value)}`);
    }
    return Object.is(value, -0) ? "0" : String(value);
  }
  if (typeof value === "string") {
    if (BARE_VALUE_RE.test(value) && !RESERVED_WORDS.has(value)) {
      return value;
    }
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    if (value.length === 0) return "[]";
    return `[${value.map((el) => formatTautScalar(el)).join(" ")}]`;
  }
  const keys = Object.keys(value).sort(compareCodepoint);
  if (keys.length === 0) return "{}";
  return `{${keys.map((k) => `${formatTautKey(k)} ${formatTautScalar(value[k]!)}`).join(" ")}}`;
}

/**
 * Escapes an arbitrary string into a GBNF double-quoted string literal (`"..."`).
 */
export function gbnfLiteral(text: string): string {
  let out = "\"";
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]!;
    const cp = text.codePointAt(i)!;
    if (cp > 0xffff) {
      out += String.fromCodePoint(cp);
      i++;
      continue;
    }
    switch (ch) {
      case "\"":
        out += "\\\"";
        break;
      case "\\":
        out += "\\\\";
        break;
      case "\n":
        out += "\\n";
        break;
      case "\r":
        out += "\\r";
        break;
      case "\t":
        out += "\\t";
        break;
      default:
        if (cp < 0x20) {
          out += `\\x${cp.toString(16).padStart(2, "0")}`;
        } else {
          out += ch;
        }
        break;
    }
  }
  out += "\"";
  return out;
}

/**
 * Sanitizes an arbitrary label (property name, $def name, path) into a valid
 * GBNF rule name fragment (`[a-z0-9-]+`).
 */
export function sanitizeRuleName(raw: string): string {
  const cleaned = raw.toLowerCase().replace(/[^a-z0-9]+/g, "-");
  let start = 0;
  let end = cleaned.length;
  while (start < end && cleaned.charCodeAt(start) === 45) start++;
  while (end > start && cleaned.charCodeAt(end - 1) === 45) end--;
  const trimmed = cleaned.slice(start, end);
  return trimmed.length > 0 ? trimmed : "item";
}

/**
 * Built-in primitive GBNF rules (matching `spec/taut.gbnf` 1:1).
 */
export const PRIMITIVE_RULES: Record<string, string> = {
  // Exact RFC 8259 primitives
  "t-null": "\"null\"",
  "t-bool": "\"true\" | \"false\"",
  "t-uint": "\"0\" | [1-9][0-9]*",
  "t-int": "\"-\"? (\"0\" | [1-9][0-9]*)",
  "t-number": "\"-\"? (\"0\" | [1-9][0-9]*) (\".\" [0-9]+)? ([eE] [+-]? [0-9]+)?",
  "t-char": "[^\"\\\\\\x00-\\x1F] | \"\\\\\" ([\"\\\\/bfnrt] | \"u\" [0-9a-fA-F][0-9a-fA-F][0-9a-fA-F][0-9a-fA-F])",
  "t-qstr": "\"\\\"\" t-char* \"\\\"\"",
  "t-bare-val": "[A-Za-z_][A-Za-z0-9_.\\-/:]*",
  "t-bare-key": "[A-Za-z_][A-Za-z0-9_\\-]*",
  "t-key": "t-bare-key | t-qstr",
  "t-multiline": "\"|\\n\" (\"|\" [^\\r\\n]* \"\\n\")+",

  // Optional Layer 1 interning & Layer 2 envelope
  "t-hash-id": "[0-9a-z][0-9a-z][0-9a-z]?[0-9a-z]?[0-9a-z]?[0-9a-z]?[0-9a-z]?[0-9a-z]?",
  "t-alias-ref": "\"$\" t-hash-id",
  "t-dict-entry": "\"$\" t-hash-id \" \" t-qstr \"\\n\"",
  "t-envelope": "\"%v \" t-uint \"\\n\"",

  // Common JSON Schema `format` rules (quoted so they are always parsed as JSON strings in TAUT)
  "t-fmt-date": "\"\\\"\" [0-9][0-9][0-9][0-9] \"-\" [0-1][0-9] \"-\" [0-3][0-9] \"\\\"\"",
  "t-fmt-time": "\"\\\"\" [0-2][0-9] \":\" [0-5][0-9] \":\" [0-5][0-9] (\".\" [0-9]+)? (\"Z\" | [+-] [0-2][0-9] \":\" [0-5][0-9])? \"\\\"\"",
  "t-fmt-datetime": "\"\\\"\" [0-9][0-9][0-9][0-9] \"-\" [0-1][0-9] \"-\" [0-3][0-9] [Tt] [0-2][0-9] \":\" [0-5][0-9] \":\" [0-5][0-9] (\".\" [0-9]+)? (\"Z\" | [+-] [0-2][0-9] \":\" [0-5][0-9]) \"\\\"\"",
  "t-fmt-uuid": "\"\\\"\" [0-9a-fA-F][0-9a-fA-F][0-9a-fA-F][0-9a-fA-F][0-9a-fA-F][0-9a-fA-F][0-9a-fA-F][0-9a-fA-F] \"-\" [0-9a-fA-F][0-9a-fA-F][0-9a-fA-F][0-9a-fA-F] \"-\" [0-9a-fA-F][0-9a-fA-F][0-9a-fA-F][0-9a-fA-F] \"-\" [0-9a-fA-F][0-9a-fA-F][0-9a-fA-F][0-9a-fA-F] \"-\" [0-9a-fA-F][0-9a-fA-F][0-9a-fA-F][0-9a-fA-F][0-9a-fA-F][0-9a-fA-F][0-9a-fA-F][0-9a-fA-F][0-9a-fA-F][0-9a-fA-F][0-9a-fA-F][0-9a-fA-F] \"\\\"\"",
  "t-fmt-email": "\"\\\"\" [A-Za-z0-9._%+\\-]+ \"@\" [A-Za-z0-9.\\-]+ \".\" [A-Za-z][A-Za-z]+ \"\\\"\"",
  "t-fmt-ipv4": "\"\\\"\" [0-9][0-9]?[0-9]? \".\" [0-9][0-9]?[0-9]? \".\" [0-9][0-9]?[0-9]? \".\" [0-9][0-9]?[0-9]? \"\\\"\"",
  "t-fmt-uri": "\"\\\"\" [a-zA-Z][a-zA-Z0-9+.\\-]* \"://\" [^\"\\\\\\x00-\\x20]+ \"\\\"\"",

  // Generic inline value fallback (for unconstrained schemas `{}` or `additionalProperties: true`)
  "t-any": "t-qstr | t-number | t-any-array | t-any-object | t-bare-val",
  "t-any-array": "\"[]\" | \"[\" t-any (\" \" t-any)* \"]\"",
  "t-any-object": "\"{}\" | \"{\" t-any-kv (\" \" t-any-kv)* \"}\"",
  "t-any-kv": "t-key \" \" t-any",
};

/**
 * Builds a bounded repetition GBNF expression for `atom` repeated between `min` and `max` times.
 * When `useCurly` is false (default), expands explicitly for maximum engine compatibility.
 */
export function buildRepetition(
  atom: string,
  min: number,
  max: number | null,
  useCurly: boolean,
): string {
  const safeMin = Math.max(0, Math.floor(min));
  const safeMax = max === null ? null : Math.max(safeMin, Math.floor(max));

  if (safeMin === 0 && safeMax === null) {
    return `${atom}*`;
  }
  if (safeMin === 1 && safeMax === null) {
    return `${atom}+`;
  }
  if (safeMin === 0 && safeMax === 1) {
    return `${atom}?`;
  }
  if (safeMin === 1 && safeMax === 1) {
    return atom;
  }
  if (safeMin === 0 && safeMax === 0) {
    return "\"\"";
  }

  if (useCurly) {
    if (safeMax === null) return `${atom}{${safeMin},}`;
    if (safeMin === safeMax) return `${atom}{${safeMin}}`;
    return `${atom}{${safeMin},${safeMax}}`;
  }

  // Explicit expansion (cap explicit expansion at 64 to prevent grammar blowup on huge maxItems)
  const MAX_EXPAND = 64;
  if (safeMin > MAX_EXPAND || (safeMax !== null && safeMax - safeMin > MAX_EXPAND)) {
    if (safeMax === null) return `${atom}{${safeMin},}`;
    if (safeMin === safeMax) return `${atom}{${safeMin}}`;
    return `${atom}{${safeMin},${safeMax}}`;
  }

  const parts: string[] = [];
  for (let i = 0; i < safeMin; i++) {
    parts.push(atom);
  }
  if (safeMax === null) {
    parts.push(`${atom}*`);
  } else {
    const optCount = safeMax - safeMin;
    for (let i = 0; i < optCount; i++) {
      parts.push(`${atom}?`);
    }
  }
  return parts.join(" ");
}
