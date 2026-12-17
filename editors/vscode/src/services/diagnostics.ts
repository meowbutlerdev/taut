import { parse, parseWithRecovery, TautError, type TautErrorCode } from "@taut-format/core";

export type DiagnosticSeverityLevel = "error" | "warning" | "info";

export interface TautDiagnostic {
  readonly severity: DiagnosticSeverityLevel;
  readonly message: string;
  readonly code: TautErrorCode | "TRUNCATED" | "PARSE_WARNING" | "UNKNOWN_ERROR";
  /** 0-based line index */
  readonly startLine: number;
  /** 0-based character offset on startLine */
  readonly startCharacter: number;
  /** 0-based line index */
  readonly endLine: number;
  /** 0-based character offset on endLine */
  readonly endCharacter: number;
}

export interface DiagnosticsOptions {
  readonly coreOnly?: boolean;
}

function computeTokenSpan(text: string, lineOneBased: number, colOneBased: number): {
  startLine: number;
  startCharacter: number;
  endLine: number;
  endCharacter: number;
} {
  const lines = text.split(/\r?\n/);
  const maxLine = Math.max(0, lines.length - 1);
  const startLine = Math.min(Math.max(0, lineOneBased - 1), maxLine);
  const lineText = lines[startLine] ?? "";
  const startCharacter = Math.min(Math.max(0, colOneBased - 1), lineText.length);

  let endCharacter = startCharacter;
  if (startCharacter < lineText.length) {
    // Highlight up to the next whitespace boundary (or at least 1 char)
    let cursor = startCharacter;
    while (cursor < lineText.length && lineText[cursor] !== " " && lineText[cursor] !== "\t") {
      cursor += 1;
    }
    endCharacter = Math.max(startCharacter + 1, cursor);
  }

  return {
    startLine,
    startCharacter,
    endLine: startLine,
    endCharacter,
  };
}

/**
 * Validates a TAUT document and returns editor-agnostic 0-based diagnostics.
 */
export function analyzeDiagnostics(
  text: string,
  options: DiagnosticsOptions = {},
): TautDiagnostic[] {
  if (text.trim().length === 0) {
    return [];
  }

  const coreOnly = options.coreOnly ?? false;
  const diagnostics: TautDiagnostic[] = [];

  try {
    const result = parse(text, { coreOnly });
    for (const warning of result.warnings) {
      diagnostics.push({
        severity: "warning",
        message: warning,
        code: "PARSE_WARNING",
        startLine: 0,
        startCharacter: 0,
        endLine: 0,
        endCharacter: Math.min(1, text.length),
      });
    }
    return diagnostics;
  } catch (err) {
    if (err instanceof TautError) {
      const span = computeTokenSpan(text, err.line, err.column);
      let message = err.message;
      if (err.code === "MISSING_EOF_SENTINEL") {
        const recovered = parseWithRecovery(text, { coreOnly });
        if (recovered.truncated) {
          message = `${err.message} — Add '@.' on the final line to terminate the document.`;
        }
      }
      diagnostics.push({
        severity: "error",
        message,
        code: err.code,
        ...span,
      });
      return diagnostics;
    }

    const fallbackMsg = err instanceof Error ? err.message : String(err);
    diagnostics.push({
      severity: "error",
      message: fallbackMsg,
      code: "UNKNOWN_ERROR",
      startLine: 0,
      startCharacter: 0,
      endLine: 0,
      endCharacter: Math.min(1, text.length),
    });
    return diagnostics;
  }
}
