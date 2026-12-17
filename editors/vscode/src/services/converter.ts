import {
  parse,
  stringify,
  TautError,
  utf8ByteLength,
  type JsonValue,
  type TautValue,
} from "@taut-format/core";

export interface TokenStats {
  readonly tautBytes: number;
  readonly jsonMinBytes: number;
  readonly tautTokens: number;
  readonly jsonMinTokens: number;
  readonly byteSavingsPct: number;
  readonly tokenSavingsPct: number;
}

export type ConvertResult =
  | {
      readonly ok: true;
      readonly output: string;
      readonly stats: TokenStats;
    }
  | {
      readonly ok: false;
      readonly error: string;
    };

const PRETOKEN_RE =
  /\s*\n+|\s+[A-Za-z_][A-Za-z0-9_]*|[A-Za-z_][A-Za-z0-9_]*|\d{1,3}|[ \t]+|[^\sA-Za-z0-9_]+/g;

/**
 * Lightweight o200k_base-calibrated BPE token estimator (zero dependencies).
 */
export function estimateTokens(text: string): number {
  if (text.length === 0) return 0;
  const matches = text.match(PRETOKEN_RE);
  if (!matches) return Math.ceil(utf8ByteLength(text) / 4);

  let tokens = 0;
  for (const chunk of matches) {
    if (chunk.includes("\n") || /^[ \t]+$/.test(chunk)) {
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

export function computeTokenStats(tautText: string, data: TautValue): TokenStats {
  const jsonMin = JSON.stringify(data) ?? "null";
  const tautBytes = utf8ByteLength(tautText);
  const jsonMinBytes = utf8ByteLength(jsonMin);
  const tautTokens = estimateTokens(tautText);
  const jsonMinTokens = estimateTokens(jsonMin);

  const byteSavingsPct =
    jsonMinBytes > 0 ? ((jsonMinBytes - tautBytes) / jsonMinBytes) * 100 : 0;
  const tokenSavingsPct =
    jsonMinTokens > 0 ? ((jsonMinTokens - tautTokens) / jsonMinTokens) * 100 : 0;

  return {
    tautBytes,
    jsonMinBytes,
    tautTokens,
    jsonMinTokens,
    byteSavingsPct: Math.round(byteSavingsPct * 10) / 10,
    tokenSavingsPct: Math.round(tokenSavingsPct * 10) / 10,
  };
}

export function convertJsonToTaut(
  jsonText: string,
  options: { readonly intern?: boolean } = {},
): ConvertResult {
  try {
    const parsed = JSON.parse(jsonText) as JsonValue;
    const taut = stringify(parsed, { intern: options.intern ?? true });
    return {
      ok: true,
      output: taut,
      stats: computeTokenStats(taut, parsed),
    };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

export function convertTautToJson(
  tautText: string,
  options: { readonly indent?: number; readonly coreOnly?: boolean } = {},
): ConvertResult {
  try {
    const parsed = parse(tautText, { coreOnly: options.coreOnly ?? false });
    const indent = options.indent ?? 2;
    const output = `${JSON.stringify(parsed.data, null, indent)}\n`;
    return {
      ok: true,
      output,
      stats: computeTokenStats(tautText, parsed.data),
    };
  } catch (err) {
    if (err instanceof TautError) {
      return { ok: false, error: err.message };
    }
    return {
      ok: false,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}
