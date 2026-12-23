import { stringify, type JsonValue } from "@taut-format/core";
import { TAUT_COMPACT_READ_GUIDE, TAUT_INLINE_READ_HINT } from "./prompts.js";

const UTF8 = new TextEncoder();
const PRETOKEN_RE =
  /\n+|[ \t][A-Za-z_][A-Za-z0-9_]*|[A-Za-z_][A-Za-z0-9_]*|\d{1,3}|[ \t]+|[\r\f\v]+|[^\sA-Za-z0-9_]+/g;

export function utf8Bytes(text: string): number {
  return UTF8.encode(text).length;
}

/**
 * Calibrated o200k_base BPE token estimator in O(N) with zero external dependencies.
 */
export function estimateTokens(text: string): number {
  if (text.length === 0) return 0;
  const matches = text.match(PRETOKEN_RE);
  if (!matches) return Math.ceil(utf8Bytes(text) / 4);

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
    const firstCp = chunk.codePointAt(0)!;
    if (firstCp > 0x7f) {
      tokens += Math.max(1, Math.ceil(utf8Bytes(chunk) / 2.4));
    } else {
      tokens += Math.max(1, Math.ceil(chunk.length / 1.7));
    }
  }
  return tokens;
}

export type FormatHintMode = "none" | "inline" | "guide";

export interface PromptContextOptions {
  /** Minimum minified JSON byte length before attempting TAUT compression. Default: 256. */
  readonly minBytes?: number;
  /** Minimum estimated token savings % required to emit TAUT. Default: 5. */
  readonly minSavingsPct?: number;
  /** Also require UTF-8 byte count to be strictly smaller than minified JSON. Default: true. */
  readonly requireByteSavings?: boolean;
  /** Enable TAUT hash-based string interning ($hash). Default: true. */
  readonly intern?: boolean;
  /** Optional TAUT reading hint prepended ONLY when TAUT format is selected. Default: "none". */
  readonly formatHint?: FormatHintMode;
  /** Optional XML wrapper tag name (e.g. "search_results" -> <search_results format="taut">...</search_results>). */
  readonly tagName?: string;
  /** Optional custom token counter (e.g. exact BPE encoder). Default: estimateTokens. */
  readonly countTokens?: (text: string) => number;
}

export interface CompressionStats {
  readonly jsonBytes: number;
  readonly tautBytes: number;
  readonly outputBytes: number;
  readonly jsonTokens: number;
  readonly tautTokens: number;
  readonly outputTokens: number;
  readonly byteSavingsPct: number;
  readonly tokenSavingsPct: number;
  readonly reason: "compressed" | "below_min_bytes" | "below_savings_threshold";
}

export interface PromptContextResult {
  /** Chosen serialization format ("taut" or "json"). */
  readonly format: "taut" | "json";
  /** Raw serialized payload (without hint or wrapper tags). */
  readonly text: string;
  /** Final prompt-ready string (including optional formatHint and tagName wrapper). */
  readonly prompt: string;
  readonly stats: CompressionStats;
}

function formatPromptOutput(
  format: "taut" | "json",
  text: string,
  formatHint: FormatHintMode,
  tagName?: string,
): string {
  const hintPrefix =
    format === "taut"
      ? formatHint === "inline"
        ? `${TAUT_INLINE_READ_HINT}\n`
        : formatHint === "guide"
          ? `${TAUT_COMPACT_READ_GUIDE}\n`
          : ""
      : "";

  const body = `${hintPrefix}${text}`;
  if (!tagName) {
    return body;
  }
  const cleanTag = tagName.replace(/[^A-Za-z0-9_.-]/g, "_");
  const normalizedBody = body.endsWith("\n") ? body : `${body}\n`;
  return `<${cleanTag} format="${format}">\n${normalizedBody}</${cleanTag}>`;
}

/**
 * Adaptively serializes structured context to Canonical TAUT v1.1 if and only if
 * the Savings Guard confirms token (and optional byte) savings over minified JSON.
 * Guarantees non-negative compression and omits TAUT hints when falling back to JSON.
 */
export function toPromptContext(
  value: JsonValue,
  options?: PromptContextOptions,
): PromptContextResult {
  const minBytes = options?.minBytes ?? 256;
  const minSavingsPct = options?.minSavingsPct ?? 5;
  const requireByteSavings = options?.requireByteSavings ?? true;
  const intern = options?.intern ?? true;
  const formatHint = options?.formatHint ?? "none";
  const countTokens = options?.countTokens ?? estimateTokens;

  const jsonMin = JSON.stringify(value);
  const jsonBytes = utf8Bytes(jsonMin);
  const jsonTokens = countTokens(jsonMin);

  if (jsonBytes < minBytes) {
    return {
      format: "json",
      text: jsonMin,
      prompt: formatPromptOutput("json", jsonMin, formatHint, options?.tagName),
      stats: {
        jsonBytes,
        tautBytes: jsonBytes,
        outputBytes: jsonBytes,
        jsonTokens,
        tautTokens: jsonTokens,
        outputTokens: jsonTokens,
        byteSavingsPct: 0,
        tokenSavingsPct: 0,
        reason: "below_min_bytes",
      },
    };
  }

  const tautText = stringify(value, { intern });
  const tautBytes = utf8Bytes(tautText);
  const tautTokens = countTokens(tautText);

  const byteSavingsPct = jsonBytes > 0 ? ((jsonBytes - tautBytes) / jsonBytes) * 100 : 0;
  const tokenSavingsPct = jsonTokens > 0 ? ((jsonTokens - tautTokens) / jsonTokens) * 100 : 0;

  const meetsBytes = !requireByteSavings || tautBytes < jsonBytes;
  const meetsTokens = tokenSavingsPct >= minSavingsPct;

  if (meetsBytes && meetsTokens) {
    return {
      format: "taut",
      text: tautText,
      prompt: formatPromptOutput("taut", tautText, formatHint, options?.tagName),
      stats: {
        jsonBytes,
        tautBytes,
        outputBytes: tautBytes,
        jsonTokens,
        tautTokens,
        outputTokens: tautTokens,
        byteSavingsPct: Number(byteSavingsPct.toFixed(2)),
        tokenSavingsPct: Number(tokenSavingsPct.toFixed(2)),
        reason: "compressed",
      },
    };
  }

  return {
    format: "json",
    text: jsonMin,
    prompt: formatPromptOutput("json", jsonMin, formatHint, options?.tagName),
    stats: {
      jsonBytes,
      tautBytes,
      outputBytes: jsonBytes,
      jsonTokens,
      tautTokens,
      outputTokens: jsonTokens,
      byteSavingsPct: Number(byteSavingsPct.toFixed(2)),
      tokenSavingsPct: Number(tokenSavingsPct.toFixed(2)),
      reason: "below_savings_threshold",
    },
  };
}
