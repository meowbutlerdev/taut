import { parseCore, stringify as tautStringify, type JsonObject, type JsonValue } from "@taut-format/core";
import { decode as toonDecode, encode as toonEncode } from "@toon-format/toon";
import { XMLBuilder, XMLParser } from "fast-xml-parser";
import yaml from "js-yaml";
import * as TOML from "smol-toml";
import type { BenchmarkDataset } from "./datasets.js";

export type FormatGroup =
  | "TAUT"
  | "1. General Standards"
  | "2. LLM Competitor"
  | "3. Prompt Convention"
  | "4. Flat Lower Bound";

export interface FormatAdapter {
  readonly id: string;
  readonly label: string;
  readonly group: FormatGroup;
  readonly supports: (ds: BenchmarkDataset) => boolean;
  readonly serialize: (value: JsonValue, ds?: BenchmarkDataset) => string;
  readonly parse: (text: string, ds?: BenchmarkDataset) => unknown;
}

export const UTF8_ENCODER = new TextEncoder();

export const xmlMinBuilder = new XMLBuilder({
  ignoreAttributes: false,
  format: false,
});

export const xmlPrettyBuilder = new XMLBuilder({
  ignoreAttributes: false,
  format: true,
  indentBy: "  ",
});

export const xmlParser = new XMLParser({
  ignoreAttributes: false,
  parseTagValue: true,
});

export function deepEqual(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true;
  if (typeof a !== typeof b || a === null || b === null) return false;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  if (Array.isArray(a) && Array.isArray(b)) {
    if (a.length !== b.length) return false;
    return a.every((v, i) => deepEqual(v, b[i]));
  }
  const oa = a as Record<string, unknown>;
  const ob = b as Record<string, unknown>;
  const ka = Object.keys(oa).sort();
  const kb = Object.keys(ob).sort();
  if (ka.length !== kb.length) return false;
  return ka.every((k, i) => k === kb[i] && deepEqual(oa[k], ob[k]));
}

export function extractFlatRows(value: JsonValue, flatArrayKey?: string): JsonObject[] {
  if (Array.isArray(value)) {
    return value as JsonObject[];
  }
  if (flatArrayKey !== undefined && typeof value === "object" && value !== null) {
    const arr = (value as JsonObject)[flatArrayKey];
    if (Array.isArray(arr)) return arr as JsonObject[];
  }
  throw new Error("Expected flat array of objects");
}

function escapeDelimitedCell(val: unknown, sep: string): string {
  if (val === undefined || val === null) return "";
  const s = typeof val === "string" ? val : String(val);
  if (s.includes(sep) || s.includes("\"") || s.includes("\n") || s.includes("\r")) {
    return `"${s.replaceAll("\"", "\"\"")}"`;
  }
  return s;
}

export function serializeDelimited(rows: readonly JsonObject[], sep: string): string {
  const colSet = new Set<string>();
  for (const r of rows) {
    for (const k of Object.keys(r)) colSet.add(k);
  }
  const cols = Array.from(colSet).sort();
  const lines: string[] = [cols.map((c) => escapeDelimitedCell(c, sep)).join(sep)];
  for (const r of rows) {
    lines.push(cols.map((c) => escapeDelimitedCell(r[c], sep)).join(sep));
  }
  return `${lines.join("\n")}\n`;
}

/**
 * RFC-4180 compliant delimited-text (CSV/TSV) parser handling quoted fields,
 * embedded delimiters/newlines, and doubled quote escapes ("").
 */
export function parseDelimited(text: string, sep: string): Record<string, string>[] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let inQuotes = false;
  let i = 0;

  while (i < text.length) {
    const ch = text[i]!;
    if (inQuotes) {
      if (ch === "\"") {
        if (text[i + 1] === "\"") {
          field += "\"";
          i += 2;
          continue;
        }
        inQuotes = false;
        i++;
        continue;
      }
      field += ch;
      i++;
      continue;
    }

    if (ch === "\"" && field.length === 0) {
      inQuotes = true;
      i++;
      continue;
    }
    if (ch === sep) {
      row.push(field);
      field = "";
      i++;
      continue;
    }
    if (ch === "\r" || ch === "\n") {
      row.push(field);
      field = "";
      if (row.length > 1 || row[0]!.length > 0) {
        rows.push(row);
      }
      row = [];
      if (ch === "\r" && text[i + 1] === "\n") {
        i += 2;
      } else {
        i++;
      }
      continue;
    }
    field += ch;
    i++;
  }

  if (field.length > 0 || row.length > 0) {
    row.push(field);
    if (row.length > 1 || row[0]!.length > 0) {
      rows.push(row);
    }
  }

  if (rows.length === 0) return [];
  const headers = rows[0]!;
  const out: Record<string, string>[] = [];
  for (let r = 1; r < rows.length; r++) {
    const cells = rows[r]!;
    const obj: Record<string, string> = {};
    for (let c = 0; c < headers.length; c++) {
      obj[headers[c]!] = cells[c] ?? "";
    }
    out.push(obj);
  }
  return out;
}

export const FORMAT_ADAPTERS: readonly FormatAdapter[] = [
  {
    id: "taut",
    label: "TAUT v1.0",
    group: "TAUT",
    supports: () => true,
    serialize: (v) => tautStringify(v),
    parse: (t) => parseCore(t),
  },
  {
    id: "json_min",
    label: "JSON (min)",
    group: "1. General Standards",
    supports: () => true,
    serialize: (v) => JSON.stringify(v),
    parse: (t) => JSON.parse(t) as unknown,
  },
  {
    id: "json_pretty",
    label: "JSON (pretty)",
    group: "1. General Standards",
    supports: () => true,
    serialize: (v) => `${JSON.stringify(v, null, 2)}\n`,
    parse: (t) => JSON.parse(t) as unknown,
  },
  {
    id: "yaml",
    label: "YAML",
    group: "1. General Standards",
    supports: () => true,
    serialize: (v) => yaml.dump(v, { noRefs: true, lineWidth: -1 }),
    parse: (t) => yaml.load(t),
  },
  {
    id: "toml",
    label: "TOML",
    group: "1. General Standards",
    supports: (ds) => !ds.hasNullOrRootArray,
    serialize: (v) => TOML.stringify(v as Record<string, unknown>),
    parse: (t) => TOML.parse(t),
  },
  {
    id: "jsonl",
    label: "JSONL",
    group: "1. General Standards",
    supports: (ds) => ds.isFlatTable,
    serialize: (v, ds) => {
      const rows = extractFlatRows(v, ds?.flatArrayKey);
      return `${rows.map((r) => JSON.stringify(r)).join("\n")}\n`;
    },
    parse: (t) =>
      t
        .split("\n")
        .filter((l) => l.trim().length > 0)
        .map((l) => JSON.parse(l) as unknown),
  },
  {
    id: "toon",
    label: "TOON",
    group: "2. LLM Competitor",
    supports: () => true,
    serialize: (v) => toonEncode(v),
    parse: (t) => toonDecode(t),
  },
  {
    id: "xml",
    label: "XML (min)",
    group: "3. Prompt Convention",
    supports: () => true,
    serialize: (v) => xmlMinBuilder.build({ root: v }) as string,
    parse: (t) => xmlParser.parse(t) as unknown,
  },
  {
    id: "csv",
    label: "CSV (Ref)",
    group: "4. Flat Lower Bound",
    supports: (ds) => ds.isFlatTable,
    serialize: (v, ds) => serializeDelimited(extractFlatRows(v, ds?.flatArrayKey), ","),
    parse: (t) => parseDelimited(t, ","),
  },
  {
    id: "tsv",
    label: "TSV (Ref)",
    group: "4. Flat Lower Bound",
    supports: (ds) => ds.isFlatTable,
    serialize: (v, ds) => serializeDelimited(extractFlatRows(v, ds?.flatArrayKey), "\t"),
    parse: (t) => parseDelimited(t, "\t"),
  },
];
