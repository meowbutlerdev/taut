import { format, TautError } from "@taut-format/core";

export interface FormatOptions {
  readonly intern?: boolean;
}

export type FormatResult =
  | {
      readonly ok: true;
      readonly formatted: string;
      readonly changed: boolean;
    }
  | {
      readonly ok: false;
      readonly error: string;
      readonly code?: string;
    };

/**
 * Formats a TAUT document into Canonical Form using @taut-format/core.
 * Never throws: if the document contains syntax errors, returns ok: false
 * so save-time formatting safely skips without corrupting the buffer.
 */
export function formatTautDocument(
  text: string,
  options: FormatOptions = {},
): FormatResult {
  if (text.trim().length === 0) {
    return { ok: true, formatted: text, changed: false };
  }

  try {
    const formatted = format(text, { intern: options.intern ?? true });
    return {
      ok: true,
      formatted,
      changed: formatted !== text,
    };
  } catch (err) {
    if (err instanceof TautError) {
      return { ok: false, error: err.message, code: err.code };
    }
    return {
      ok: false,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}
