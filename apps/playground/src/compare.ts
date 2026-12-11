/**
 * Zero-dependency browser serializers (YAML, TOON) & lightweight o200k-calibrated
 * BPE token estimator for the TAUT v1.0 Playground.
 *
 * Keeps the static playground bundle tiny (<15 KB gzip) instead of shipping a
 * ~3.5 MB BPE rank table to the browser.
 */

import type { JsonObject, JsonValue } from "@taut-format/core";

const UTF8 = new TextEncoder();

export function utf8Bytes(text: string): number {
  return UTF8.encode(text).length;
}

// ============================================================================
// 1. Lightweight YAML 1.2 Serializer (Canonical 2-space block style)
// ============================================================================

const YAML_RESERVED = new Set([
  "true",
  "false",
  "null",
  "~",
  "yes",
  "no",
  "on",
  "off",
  "y",
  "n",
]);

function needsYamlQuote(s: string): boolean {
  if (s.length === 0) return true;
  if (YAML_RESERVED.has(s.toLowerCase())) return true;
  if (/^[+-]?(\d+(\.\d+)?([eE][+-]?\d+)?|0x[0-9a-fA-F]+|0o[0-7]+|\.[a-zA-Z]+)$/.test(s)) {
    return true;
  }
  if (/^\s|\s$/.test(s)) return true;
  if (/[:#[\]{},&*?|<>=!%@`"'\\]/.test(s)) return true;
  if (s.startsWith("-") || s.startsWith("?")) return true;
  return false;
}

function formatYamlScalar(v: JsonValue, indent: number): string {
  if (v === null) return "null";
  if (typeof v === "boolean" || typeof v === "number") return String(v);
  if (typeof v === "string") {
    if (v.includes("\n")) {
      const pad = " ".repeat(indent + 2);
      const chomp = v.endsWith("\n") ? "|" : "|-";
      const lines = (v.endsWith("\n") ? v.slice(0, -1) : v).split("\n");
      return `${chomp}\n${lines.map((l) => (l.length > 0 ? `${pad}${l}` : "")).join("\n")}`;
    }
    return needsYamlQuote(v) ? JSON.stringify(v) : v;
  }
  return JSON.stringify(v);
}

function dumpYamlNode(v: JsonValue, indent: number): string {
  const pad = " ".repeat(indent);
  if (v === null || typeof v !== "object") {
    return formatYamlScalar(v, indent);
  }
  if (Array.isArray(v)) {
    if (v.length === 0) return "[]";
    return v
      .map((item) => {
        if (item !== null && typeof item === "object") {
          if (Array.isArray(item) && item.length === 0) return `${pad}- []`;
          if (!Array.isArray(item) && Object.keys(item).length === 0) return `${pad}- {}`;
          const child = dumpYamlNode(item, indent + 2);
          const stripped = child.startsWith(" ".repeat(indent + 2))
            ? child.slice(indent + 2)
            : child;
          return `${pad}- ${stripped}`;
        }
        return `${pad}- ${formatYamlScalar(item, indent)}`;
      })
      .join("\n");
  }
  const entries = Object.entries(v);
  if (entries.length === 0) return "{}";
  return entries
    .map(([k, val]) => {
      const key = needsYamlQuote(k) ? JSON.stringify(k) : k;
      if (val !== null && typeof val === "object") {
        if (Array.isArray(val) && val.length === 0) return `${pad}${key}: []`;
        if (!Array.isArray(val) && Object.keys(val).length === 0) return `${pad}${key}: {}`;
        return `${pad}${key}:\n${dumpYamlNode(val, indent + 2)}`;
      }
      return `${pad}${key}: ${formatYamlScalar(val, indent)}`;
    })
    .join("\n");
}

export function serializeYaml(value: JsonValue): string {
  return `${dumpYamlNode(value, 0)}\n`;
}

// ============================================================================
// 2. Lightweight TOON Serializer (Tabular arrays + 2-space indented objects)
// ============================================================================

function isPrimitive(v: JsonValue): v is string | number | boolean | null {
  return v === null || typeof v !== "object";
}

function needsToonQuote(s: string): boolean {
  if (s.length === 0) return true;
  if (s === "true" || s === "false" || s === "null") return true;
  if (/^-?\d+(\.\d+)?([eE][+-]?\d+)?$/.test(s)) return true;
  if (/^\s|\s$/.test(s)) return true;
  if (/[,"\n\r\t:\\[\]{}]/.test(s)) return true;
  return false;
}

function formatToonPrimitive(v: string | number | boolean | null): string {
  if (v === null) return "null";
  if (typeof v === "boolean" || typeof v === "number") return String(v);
  return needsToonQuote(v) ? JSON.stringify(v) : v;
}

function isUniformPrimitiveTable(arr: readonly JsonValue[]): string[] | null {
  if (arr.length === 0) return null;
  let cols: string[] | null = null;
  for (const item of arr) {
    if (item === null || typeof item !== "object" || Array.isArray(item)) return null;
    const keys = Object.keys(item);
    if (keys.length === 0) return null;
    for (const k of keys) {
      if (!isPrimitive((item as JsonObject)[k]!)) return null;
    }
    if (cols === null) {
      cols = keys;
    } else if (keys.length !== cols.length || !keys.every((k, i) => k === cols![i])) {
      return null;
    }
  }
  return cols;
}

function formatToonKey(k: string): string {
  return /^[A-Za-z_][A-Za-z0-9_.]*$/.test(k) ? k : JSON.stringify(k);
}

function dumpToonArray(keyPrefix: string, arr: readonly JsonValue[], indent: number): string {
  const pad = " ".repeat(indent);
  if (arr.length === 0) {
    return `${pad}${keyPrefix}[0]:`;
  }
  if (arr.every(isPrimitive)) {
    const vals = arr.map((x) => formatToonPrimitive(x)).join(",");
    return `${pad}${keyPrefix}[${arr.length}]: ${vals}`;
  }
  const cols = isUniformPrimitiveTable(arr);
  if (cols !== null) {
    const header = `${pad}${keyPrefix}[${arr.length}]{${cols.map(formatToonKey).join(",")}}:`;
    const rowPad = " ".repeat(indent + 2);
    const rows = arr.map((row) => {
      const obj = row as JsonObject;
      return `${rowPad}${cols.map((c) => formatToonPrimitive(obj[c] as string | number | boolean | null)).join(",")}`;
    });
    return `${header}\n${rows.join("\n")}`;
  }
  const lines: string[] = [`${pad}${keyPrefix}[${arr.length}]:`];
  const itemPad = " ".repeat(indent + 2);
  for (const item of arr) {
    if (isPrimitive(item)) {
      lines.push(`${itemPad}- ${formatToonPrimitive(item)}`);
    } else if (Array.isArray(item)) {
      const inner = dumpToonArray("", item, indent + 4).trimStart();
      lines.push(`${itemPad}- ${inner}`);
    } else {
      const entries = Object.entries(item);
      if (entries.length === 0) {
        lines.push(`${itemPad}-`);
      } else {
        const [firstK, firstV] = entries[0]!;
        const rest = entries.slice(1);
        const firstLine = dumpToonField(firstK, firstV, indent + 4).trimStart();
        lines.push(`${itemPad}- ${firstLine}`);
        for (const [rk, rv] of rest) {
          lines.push(dumpToonField(rk, rv, indent + 4));
        }
      }
    }
  }
  return lines.join("\n");
}

function dumpToonField(key: string, val: JsonValue, indent: number): string {
  const pad = " ".repeat(indent);
  const k = formatToonKey(key);
  if (isPrimitive(val)) {
    return `${pad}${k}: ${formatToonPrimitive(val)}`;
  }
  if (Array.isArray(val)) {
    return dumpToonArray(k, val, indent);
  }
  const entries = Object.entries(val);
  if (entries.length === 0) {
    return `${pad}${k}:`;
  }
  const body = entries.map(([ck, cv]) => dumpToonField(ck, cv, indent + 2)).join("\n");
  return `${pad}${k}:\n${body}`;
}

export function serializeToon(value: JsonValue): string {
  if (isPrimitive(value)) return formatToonPrimitive(value);
  if (Array.isArray(value)) return dumpToonArray("", value, 0);
  const entries = Object.entries(value);
  if (entries.length === 0) return "";
  return entries.map(([k, v]) => dumpToonField(k, v, 0)).join("\n");
}

// ============================================================================
// 3. o200k_base-Calibrated Lightweight Token Estimator (<1 KB, zero deps)
// ============================================================================

const PRETOKEN_RE =
  /\s*\n+|\s+[A-Za-z_][A-Za-z0-9_]*|[A-Za-z_][A-Za-z0-9_]*|\d{1,3}|[ \t]+|[^\sA-Za-z0-9_]+/g;

/**
 * Estimates `o200k_base` BPE token count in O(N) without loading a 3.5 MB vocabulary.
 * Calibrated across structured data formats (JSON, YAML, TOON, TAUT).
 */
export function estimateTokens(text: string): number {
  if (text.length === 0) return 0;
  let tokens = 0;
  const matches = text.match(PRETOKEN_RE);
  if (!matches) return Math.ceil(utf8Bytes(text) / 4);

  for (const chunk of matches) {
    if (chunk.includes("\n")) {
      // Leading spaces + newline are usually 1-2 tokens
      tokens += Math.max(1, Math.ceil(chunk.length / 4));
      continue;
    }
    if (/^[ \t]+$/.test(chunk)) {
      // Indentation runs pack 2-4 spaces per token in o200k_base
      tokens += Math.max(1, Math.ceil(chunk.length / 4));
      continue;
    }
    if (/^\d{1,3}$/.test(chunk)) {
      tokens += 1;
      continue;
    }
    if (/^\s?[A-Za-z_][A-Za-z0-9_]*$/.test(chunk)) {
      // Identifiers split roughly on camelCase/underscore/long segments
      const trimmed = chunk.trimStart();
      if (trimmed.length <= 7 && !trimmed.includes("_")) {
        tokens += 1;
      } else {
        const parts = trimmed.split("_").filter(Boolean);
        let sub = Math.max(1, parts.length);
        for (const p of parts) {
          if (p.length > 8) sub += Math.floor((p.length - 1) / 6);
        }
        tokens += sub;
      }
      continue;
    }
    // Punctuation or non-ASCII (e.g. Korean / emoji)
    const firstCp = chunk.codePointAt(0)!;
    if (firstCp > 0x7f) {
      // Non-ASCII UTF-8 averages ~0.6-1.0 tokens per char in o200k_base
      tokens += Math.max(1, Math.ceil(utf8Bytes(chunk) / 2.4));
    } else {
      // Short ASCII punctuation runs like `":`, `",`, `[{` often merge into 1 token per 1-2 chars
      tokens += Math.max(1, Math.ceil(chunk.length / 1.7));
    }
  }
  return tokens;
}

// ============================================================================
// 4. Unified Format Comparison Snapshot
// ============================================================================

export interface FormatMetric {
  readonly id: "taut" | "json_min" | "toon" | "yaml";
  readonly label: string;
  readonly bytes: number;
  readonly tokens: number;
  readonly byteDeltaVsJsonPct: number;
  readonly tokenDeltaVsJsonPct: number;
  readonly isPrimary: boolean;
}

export function computeFormatComparison(value: JsonValue, tautText: string): FormatMetric[] {
  const jsonMin = JSON.stringify(value);
  const yamlText = serializeYaml(value);
  const toonText = serializeToon(value);

  const raw: Array<{ id: FormatMetric["id"]; label: string; text: string; isPrimary: boolean }> = [
    { id: "taut", label: "TAUT v1.0", text: tautText, isPrimary: true },
    { id: "json_min", label: "JSON (min)", text: jsonMin, isPrimary: false },
    { id: "toon", label: "TOON", text: toonText, isPrimary: false },
    { id: "yaml", label: "YAML", text: yamlText, isPrimary: false },
  ];

  const baseBytes = utf8Bytes(jsonMin);
  const baseTokens = estimateTokens(jsonMin);

  return raw.map((item) => {
    const bytes = utf8Bytes(item.text);
    const tokens = estimateTokens(item.text);
    return {
      id: item.id,
      label: item.label,
      bytes,
      tokens,
      byteDeltaVsJsonPct: baseBytes > 0 ? ((bytes - baseBytes) / baseBytes) * 100 : 0,
      tokenDeltaVsJsonPct: baseTokens > 0 ? ((tokens - baseTokens) / baseTokens) * 100 : 0,
      isPrimary: item.isPrimary,
    };
  });
}
