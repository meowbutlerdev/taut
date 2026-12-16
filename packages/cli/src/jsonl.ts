import type { JsonValue } from "@taut-format/core";

/**
 * Parses a JSON Lines (JSONL / NDJSON) text stream into an array of JSON values.
 * Skips blank / whitespace-only lines and reports 1-based line numbers on syntax errors.
 */
export function parseJsonl(input: string): JsonValue[] {
  const rows: JsonValue[] = [];
  const len = input.length;
  let lineStart = 0;
  let lineNum = 1;

  while (lineStart <= len) {
    let lineEnd = input.indexOf("\n", lineStart);
    if (lineEnd === -1) {
      lineEnd = len;
    }

    let end = lineEnd;
    if (end > lineStart && input.charCodeAt(end - 1) === 13 /* \r */) {
      end -= 1;
    }

    const slice = input.slice(lineStart, end).trim();
    if (slice.length > 0) {
      try {
        rows.push(JSON.parse(slice) as JsonValue);
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        throw new SyntaxError(`Invalid JSON on JSONL line ${lineNum}: ${msg}`);
      }
    }

    if (lineEnd === len) {
      break;
    }
    lineStart = lineEnd + 1;
    lineNum += 1;
  }

  return rows;
}
