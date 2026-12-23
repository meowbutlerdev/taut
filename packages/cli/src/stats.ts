import { stringify, utf8ByteLength, type JsonValue } from "@taut-format/core";

const PRETOKEN_RE =
  /\n+|[ \t][A-Za-z_][A-Za-z0-9_]*|[A-Za-z_][A-Za-z0-9_]*|\d{1,3}|[ \t]+|[\r\f\v]+|[^\sA-Za-z0-9_]+/g;

/**
 * Estimates `o200k_base` BPE token count in O(N) with zero external dependencies.
 * Calibrated across structured data formats (TAUT, JSON).
 */
export function estimateTokens(text: string): number {
  if (text.length === 0) return 0;
  const matches = text.match(PRETOKEN_RE);
  if (!matches) return Math.ceil(utf8ByteLength(text) / 4);

  let tokens = 0;
  for (const chunk of matches) {
    if (chunk.includes("\n")) {
      tokens += Math.max(1, Math.ceil(chunk.length / 4));
      continue;
    }
    if (/^[ \t]+$/.test(chunk)) {
      tokens += Math.max(1, Math.ceil(chunk.length / 4));
      continue;
    }
    if (/^\d{1,3}$/.test(chunk)) {
      tokens += 1;
      continue;
    }
    if (/^\s?[A-Za-z_][A-Za-z0-9_]*$/.test(chunk)) {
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
    const firstCp = chunk.codePointAt(0) ?? 0;
    if (firstCp > 0x7f) {
      tokens += Math.max(1, Math.ceil(utf8ByteLength(chunk) / 2.4));
    } else {
      tokens += Math.max(1, Math.ceil(chunk.length / 1.7));
    }
  }
  return tokens;
}

export interface FormatStatsRow {
  readonly id: "taut" | "taut_no_intern" | "json_min" | "json_pretty";
  readonly label: string;
  readonly bytes: number;
  readonly estTokens: number;
  readonly byteDeltaVsJsonMinPct: number;
  readonly tokenDeltaVsJsonMinPct: number;
}

export interface StatsReport {
  readonly inputFormat: "json" | "taut";
  readonly tokenizer: string;
  readonly tokenizerMode: "estimate" | "exact";
  readonly tokenizerNote: string;
  readonly formats: readonly FormatStatsRow[];
}

function roundPct(value: number): number {
  return Math.round(value * 10) / 10;
}

export interface StatsTokenizer {
  readonly id: string;
  readonly mode: "estimate" | "exact";
  readonly note: string;
  count(text: string): number;
}

const DEFAULT_TOKENIZER: StatsTokenizer = {
  id: "estimate",
  mode: "estimate",
  note: "Zero-dependency o200k_base-calibrated BPE estimate",
  count: estimateTokens,
};

export function computeStats(
  value: JsonValue,
  inputFormat: "json" | "taut",
  tokenizer: StatsTokenizer = DEFAULT_TOKENIZER,
): StatsReport {
  const tautCanonical = stringify(value, { intern: true });
  const tautNoIntern = stringify(value, { intern: false });
  const jsonMin = JSON.stringify(value);
  const jsonPretty = JSON.stringify(value, null, 2);

  const baseBytes = utf8ByteLength(jsonMin);
  const baseTokens = tokenizer.count(jsonMin);

  const candidates: ReadonlyArray<{
    readonly id: FormatStatsRow["id"];
    readonly label: string;
    readonly text: string;
  }> = [
    { id: "taut", label: "TAUT", text: tautCanonical },
    { id: "taut_no_intern", label: "TAUT (no-intern)", text: tautNoIntern },
    { id: "json_min", label: "JSON (min)", text: jsonMin },
    { id: "json_pretty", label: "JSON (pretty)", text: jsonPretty },
  ];

  const formats: FormatStatsRow[] = candidates.map((entry) => {
    const bytes = utf8ByteLength(entry.text);
    const estTokens = tokenizer.count(entry.text);
    const byteDelta = baseBytes > 0 ? ((bytes - baseBytes) / baseBytes) * 100 : 0;
    const tokenDelta = baseTokens > 0 ? ((estTokens - baseTokens) / baseTokens) * 100 : 0;
    return {
      id: entry.id,
      label: entry.label,
      bytes,
      estTokens,
      byteDeltaVsJsonMinPct: roundPct(byteDelta),
      tokenDeltaVsJsonMinPct: roundPct(tokenDelta),
    };
  });

  return {
    inputFormat,
    tokenizer: tokenizer.id,
    tokenizerMode: tokenizer.mode,
    tokenizerNote: tokenizer.note,
    formats,
  };
}

function formatSignedPct(pct: number, isBaseline: boolean): string {
  if (isBaseline) return "baseline";
  const sign = pct > 0 ? "+" : "";
  return `${sign}${pct.toFixed(1)}%`;
}

export function formatStatsTable(report: StatsReport): string {
  const tokenHeader =
    report.tokenizerMode === "exact"
      ? `Tokens (${report.tokenizer})`
      : "Est. Tokens (o200k)";
  const headers = ["Format", "UTF-8 Bytes", "vs JSON(min)", tokenHeader, "vs JSON(min)"];
  const rows = report.formats.map((row) => {
    const isBaseline = row.id === "json_min";
    return [
      row.label,
      row.bytes.toLocaleString("en-US"),
      formatSignedPct(row.byteDeltaVsJsonMinPct, isBaseline),
      row.estTokens.toLocaleString("en-US"),
      formatSignedPct(row.tokenDeltaVsJsonMinPct, isBaseline),
    ];
  });

  const widths = headers.map((header, colIdx) => {
    let max = header.length;
    for (const row of rows) {
      const cell = row[colIdx] ?? "";
      if (cell.length > max) max = cell.length;
    }
    return max;
  });

  const formatRow = (cells: readonly string[]): string =>
    cells
      .map((cell, idx) => {
        const width = widths[idx] ?? cell.length;
        return idx === 0 ? cell.padEnd(width) : cell.padStart(width);
      })
      .join("  ");

  const separator = widths.map((w) => "-".repeat(w)).join("  ");
  const lines = [
    formatRow(headers),
    separator,
    ...rows.map(formatRow),
    "",
    `Input: ${report.inputFormat.toUpperCase()} | ${report.tokenizerNote}`,
  ];
  return `${lines.join("\n")}\n`;
}
