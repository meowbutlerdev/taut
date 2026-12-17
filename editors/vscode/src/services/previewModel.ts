import {
  isBlobRef,
  parse,
  recover,
  TautError,
  type TautMeta,
  type TautObject,
  type TautValue,
} from "@taut-format/core";
import { computeTokenStats, type TokenStats } from "./converter.js";

export interface DictEntryPreview {
  readonly id: string;
  readonly value: string;
}

export type PreviewCellKind =
  | "absent"
  | "null"
  | "boolean"
  | "number"
  | "string"
  | "blob"
  | "complex";

export interface PreviewTableCell {
  readonly kind: PreviewCellKind;
  readonly display: string;
}

export interface PreviewTableSection {
  readonly path: string;
  readonly columns: readonly string[];
  readonly rows: readonly (readonly PreviewTableCell[])[];
}

export interface PreviewErrorInfo {
  readonly code: string;
  readonly message: string;
  readonly line?: number;
  readonly column?: number;
}

export interface PreviewModel {
  readonly status: "valid" | "truncated" | "error" | "empty";
  readonly data: TautValue | null;
  readonly jsonText: string | null;
  readonly meta: TautMeta;
  readonly stats: TokenStats | null;
  readonly dictEntries: readonly DictEntryPreview[];
  readonly tables: readonly PreviewTableSection[];
  readonly warnings: readonly string[];
  readonly activeSection: string | null;
  readonly error: PreviewErrorInfo | null;
}

const DICT_LINE_RE = /^[ \t]*\$([0-9a-z]{2,})[ \t]+("(?:\\.|[^"\\])*")[ \t]*$/;

export function extractDictEntries(text: string): DictEntryPreview[] {
  const entries: DictEntryPreview[] = [];
  const lines = text.split(/\r?\n/);
  for (const line of lines) {
    const trimmed = line.trim();
    if (trimmed.length === 0 || trimmed.startsWith("%")) continue;
    if (!trimmed.startsWith("$")) break;
    const match = DICT_LINE_RE.exec(line);
    if (match && match[1] && match[2]) {
      try {
        entries.push({
          id: `$${match[1]}`,
          value: JSON.parse(match[2]) as string,
        });
      } catch {
        entries.push({ id: `$${match[1]}`, value: match[2] });
      }
    }
  }
  return entries;
}

function isPlainObject(v: TautValue): v is TautObject {
  return v !== null && typeof v === "object" && !Array.isArray(v) && !isBlobRef(v);
}

function toPreviewCell(hasKey: boolean, value: TautValue | undefined): PreviewTableCell {
  if (!hasKey) {
    return { kind: "absent", display: "~" };
  }
  if (value === null || value === undefined) {
    return { kind: "null", display: "null" };
  }
  if (typeof value === "boolean") {
    return { kind: "boolean", display: String(value) };
  }
  if (typeof value === "number") {
    return { kind: "number", display: String(value) };
  }
  if (typeof value === "string") {
    return { kind: "string", display: value };
  }
  if (isBlobRef(value)) {
    return { kind: "blob", display: `&${value.scheme}:${value.id}` };
  }
  return { kind: "complex", display: JSON.stringify(value) };
}

function collectTables(
  value: TautValue,
  path: string,
  out: PreviewTableSection[],
  maxTables = 24,
): void {
  if (out.length >= maxTables || value === null || typeof value !== "object") {
    return;
  }
  if (isBlobRef(value)) {
    return;
  }
  if (Array.isArray(value)) {
    if (value.length > 0 && value.every(isPlainObject)) {
      const colSet = new Set<string>();
      for (const row of value) {
        for (const k of Object.keys(row)) {
          colSet.add(k);
        }
      }
      const columns = Array.from(colSet);
      if (columns.length > 0) {
        const rows = value.map((row) =>
          columns.map((col) => {
            const hasKey = Object.prototype.hasOwnProperty.call(row, col);
            return toPreviewCell(hasKey, row[col]);
          }),
        );
        out.push({
          path: path.length > 0 ? `@${path}` : "@",
          columns,
          rows,
        });
      }
    }
    for (let i = 0; i < value.length; i += 1) {
      const item = value[i];
      if (item !== undefined && isPlainObject(item)) {
        for (const [k, child] of Object.entries(item)) {
          if (Array.isArray(child) || isPlainObject(child)) {
            const childPath = path.length > 0 ? `${path}[${i}].${k}` : `[${i}].${k}`;
            collectTables(child, childPath, out, maxTables);
          }
        }
      }
    }
    return;
  }

  for (const [key, child] of Object.entries(value)) {
    const childPath = path.length > 0 ? `${path}.${key}` : key;
    collectTables(child, childPath, out, maxTables);
  }
}

export function buildPreviewModel(
  text: string,
  options: { readonly coreOnly?: boolean } = {},
): PreviewModel {
  const dictEntries = extractDictEntries(text);

  if (text.trim().length === 0) {
    return {
      status: "empty",
      data: null,
      jsonText: null,
      meta: {},
      stats: null,
      dictEntries: [],
      tables: [],
      warnings: [],
      activeSection: null,
      error: null,
    };
  }

  const coreOnly = options.coreOnly ?? false;

  try {
    const parsed = parse(text, { coreOnly });
    const tables: PreviewTableSection[] = [];
    collectTables(parsed.data, "", tables);

    return {
      status: "valid",
      data: parsed.data,
      jsonText: `${JSON.stringify(parsed.data, null, 2)}\n`,
      meta: parsed.meta,
      stats: computeTokenStats(text, parsed.data),
      dictEntries,
      tables,
      warnings: parsed.warnings,
      activeSection: null,
      error: null,
    };
  } catch (err) {
    const errorInfo: PreviewErrorInfo =
      err instanceof TautError
        ? {
            code: err.code,
            message: err.message,
            line: err.line,
            column: err.column,
          }
        : {
            code: "UNKNOWN_ERROR",
            message: err instanceof Error ? err.message : String(err),
          };

    const recovered = recover(text, { coreOnly });
    if (recovered.truncated && recovered.value !== null) {
      const tables: PreviewTableSection[] = [];
      collectTables(recovered.value, "", tables);
      return {
        status: "truncated",
        data: recovered.value,
        jsonText: `${JSON.stringify(recovered.value, null, 2)}\n`,
        meta: recovered.meta,
        stats: computeTokenStats(text, recovered.value),
        dictEntries,
        tables,
        warnings: [],
        activeSection: recovered.activeSection,
        error: errorInfo,
      };
    }

    return {
      status: "error",
      data: null,
      jsonText: null,
      meta: recovered.meta,
      stats: null,
      dictEntries,
      tables: [],
      warnings: [],
      activeSection: recovered.activeSection,
      error: errorInfo,
    };
  }
}
