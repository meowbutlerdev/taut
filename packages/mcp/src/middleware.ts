import { stringify, type JsonValue } from "@taut-format/core";
import type { McpToolCallResult } from "./protocol.js";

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

/**
 * Strips a single outer Markdown fenced code block (e.g. ```taut ... ``` or ```json ... ```).
 */
export function stripCodeFence(text: string): string {
  const trimmed = text.trim();
  const match = /^```[A-Za-z0-9_-]*[ \t]*\r?\n([\s\S]*?)\r?\n```$/.exec(trimmed);
  if (match) {
    return `${match[1]!}\n`;
  }
  return text;
}

export interface CompressContextOptions {
  /** Minimum minified JSON byte size before attempting TAUT compression. Default: 256. */
  readonly minBytes?: number;
  /** Minimum estimated token savings percentage required to emit TAUT. Default: 5. */
  readonly minSavingsPct?: number;
  /** Require UTF-8 byte count to also be strictly smaller than minified JSON. Default: true. */
  readonly requireByteSavings?: boolean;
  /** Enable TAUT hash-based string interning ($hash). Default: true. */
  readonly intern?: boolean;
  /** Optional custom token counter (e.g. exact BPE counter). Default: estimateTokens. */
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

export interface CompressedContextResult {
  readonly format: "taut" | "json";
  readonly text: string;
  readonly stats: CompressionStats;
}

/**
 * Compresses a JSON value into Canonical TAUT if and only if the Savings Guard
 * confirms meaningful token (and optional byte) savings over minified JSON.
 * Guarantees non-negative compression on every payload.
 */
export function compressToolResult(
  value: JsonValue,
  options?: CompressContextOptions,
): CompressedContextResult {
  const minBytes = options?.minBytes ?? 256;
  const minSavingsPct = options?.minSavingsPct ?? 5;
  const requireByteSavings = options?.requireByteSavings ?? true;
  const intern = options?.intern ?? true;
  const countTokens = options?.countTokens ?? estimateTokens;

  const jsonMin = JSON.stringify(value);
  const jsonBytes = utf8Bytes(jsonMin);
  const jsonTokens = countTokens(jsonMin);

  if (jsonBytes < minBytes) {
    return {
      format: "json",
      text: jsonMin,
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

/**
 * Wraps an existing MCP tool handler so any JSON text blocks in its response are
 * transparently compressed to TAUT when the Savings Guard is satisfied.
 * Non-JSON text blocks and error responses pass through unchanged.
 */
export function wrapMcpTool<TArgs, TResult extends McpToolCallResult>(
  handler: (args: TArgs) => Promise<TResult> | TResult,
  options?: CompressContextOptions,
): (args: TArgs) => Promise<TResult> {
  return async (args: TArgs): Promise<TResult> => {
    const result = await handler(args);
    if (result.isError || !Array.isArray(result.content)) {
      return result;
    }

    const nextContent = result.content.map((item) => {
      if (item.type !== "text") {
        return item;
      }
      const trimmed = item.text.trim();
      if (
        !(
          (trimmed.startsWith("{") && trimmed.endsWith("}")) ||
          (trimmed.startsWith("[") && trimmed.endsWith("]"))
        )
      ) {
        return item;
      }
      try {
        const parsed = JSON.parse(trimmed) as JsonValue;
        const compressed = compressToolResult(parsed, options);
        if (compressed.format === "taut") {
          return { ...item, text: compressed.text };
        }
        return item;
      } catch {
        return item;
      }
    });

    return {
      ...result,
      content: nextContent,
    };
  };
}
