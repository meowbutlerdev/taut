import { parse, parseCore, recover, type JsonValue } from "@taut-format/core";

/**
 * Strips a single outer Markdown fenced code block (e.g. ```taut ... ``` or ```json ... ```).
 * When `extractEmbedded` is true, extracts the first fenced block from surrounding prose.
 */
export function stripCodeFence(text: string, extractEmbedded = false): string {
  const trimmed = text.trim();
  const exact = /^```[A-Za-z0-9_-]*[ \t]*\r?\n([\s\S]*?)\r?\n```$/.exec(trimmed);
  if (exact) {
    return `${exact[1]!}\n`;
  }
  // Handle truncated fenced block (opening ``` without closing ```)
  const openOnly = /^```[A-Za-z0-9_-]*[ \t]*\r?\n([\s\S]*)$/.exec(trimmed);
  if (openOnly) {
    return openOnly[1]!;
  }
  if (extractEmbedded) {
    let searchFrom = 0;
    while (searchFrom < trimmed.length) {
      const start = trimmed.indexOf("```", searchFrom);
      if (start === -1) break;
      const nl = trimmed.indexOf("\n", start + 3);
      if (nl === -1) break;
      let header = trimmed.slice(start + 3, nl);
      if (header.endsWith("\r")) header = header.slice(0, -1);
      const lang = header.trimEnd();
      if (lang === "" || lang === "taut" || lang === "json") {
        const contentStart = nl + 1;
        const closeIdx = trimmed.indexOf("\n```", contentStart);
        if (closeIdx !== -1) {
          const contentEnd =
            closeIdx > contentStart && trimmed.charCodeAt(closeIdx - 1) === 13
              ? closeIdx - 1
              : closeIdx;
          return `${trimmed.slice(contentStart, contentEnd)}\n`;
        }
        break;
      }
      searchFrom = nl + 1;
    }
  }
  return text;
}

export interface ParseModelOutputOptions {
  /** Strip Markdown code fences before parsing. Default: true. */
  readonly stripCodeFence?: boolean;
  /** Extract a fenced TAUT/JSON block embedded inside surrounding prose. Default: false. */
  readonly extractFencedBlock?: boolean;
  /** Use TAUT recover() when `@.` EOF sentinel is missing (max_tokens truncation). Default: true. */
  readonly allowRecovery?: boolean;
  /** Fall back to JSON.parse() if model emitted JSON instead of TAUT. Default: true. */
  readonly allowJsonFallback?: boolean;
  /** Parse Layer 2 envelopes/blobs via parse() instead of strict parseCore(). Default: false. */
  readonly layer2?: boolean;
}

export interface ParseModelOutputSuccess<T = JsonValue> {
  readonly ok: true;
  readonly format: "taut" | "json";
  readonly value: T;
  readonly truncated: boolean;
  readonly truncatedAt: number | null;
  readonly activeSection: string | null;
}

export interface ParseModelOutputFailure {
  readonly ok: false;
  readonly error: string;
}

export type ParseModelOutputResult<T = JsonValue> =
  | ParseModelOutputSuccess<T>
  | ParseModelOutputFailure;

/**
 * Non-throwing, resilient LLM output parser supporting TAUT v1.1 strict parsing,
 * deterministic truncation recovery, Markdown code-fence stripping, and JSON fallback.
 */
export function parseModelOutput<T = JsonValue>(
  rawText: string,
  options?: ParseModelOutputOptions,
): ParseModelOutputResult<T> {
  const doStrip = options?.stripCodeFence !== false;
  const extractEmbedded = options?.extractFencedBlock === true;
  const allowRecovery = options?.allowRecovery !== false;
  const allowJsonFallback = options?.allowJsonFallback !== false;
  const layer2 = options?.layer2 === true;

  const candidate = doStrip ? stripCodeFence(rawText, extractEmbedded) : rawText;
  const trimmed = candidate.trim();

  if (trimmed.length === 0) {
    return { ok: false, error: "Model output is empty." };
  }

  // Fast-path JSON check when input clearly starts with JSON delimiters and lacks TAUT @.
  const looksLikeJson =
    allowJsonFallback &&
    (trimmed.startsWith("{") || trimmed.startsWith("[")) &&
    !trimmed.endsWith("@.");

  if (looksLikeJson) {
    try {
      const value = JSON.parse(trimmed) as T;
      return {
        ok: true,
        format: "json",
        value,
        truncated: false,
        truncatedAt: null,
        activeSection: null,
      };
    } catch {
      // Fall through to TAUT parser/recovery
    }
  }

  // 1. Strict TAUT parse
  let tautErrorMessage = "";
  try {
    if (layer2) {
      const parsed = parse(candidate);
      if (!parsed.truncated || allowRecovery) {
        return {
          ok: true,
          format: "taut",
          value: parsed.data as T,
          truncated: parsed.truncated,
          truncatedAt: null,
          activeSection: null,
        };
      }
      tautErrorMessage = "TAUT Layer 2 document is truncated (missing @. EOF sentinel).";
    } else {
      const value = parseCore(candidate) as T;
      return {
        ok: true,
        format: "taut",
        value,
        truncated: false,
        truncatedAt: null,
        activeSection: null,
      };
    }
  } catch (err) {
    tautErrorMessage = err instanceof Error ? err.message : String(err);
  }

  // 2. Deterministic TAUT truncation recovery
  if (allowRecovery) {
    try {
      const recovered = recover(candidate);
      if (recovered.error === null && recovered.value !== null) {
        return {
          ok: true,
          format: "taut",
          value: recovered.value as T,
          truncated: recovered.truncated,
          truncatedAt: recovered.truncatedAt,
          activeSection: recovered.activeSection,
        };
      }
    } catch (err) {
      if (!tautErrorMessage) {
        tautErrorMessage = err instanceof Error ? err.message : String(err);
      }
    }
  }

  // 3. JSON fallback
  if (allowJsonFallback) {
    try {
      const value = JSON.parse(trimmed) as T;
      return {
        ok: true,
        format: "json",
        value,
        truncated: false,
        truncatedAt: null,
        activeSection: null,
      };
    } catch {
      // Keep original TAUT error message
    }
  }

  return {
    ok: false,
    error: tautErrorMessage || "Failed to parse model output as TAUT or JSON.",
  };
}
