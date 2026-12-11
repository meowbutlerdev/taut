import { parseCore, parseWithRecovery } from "./parser.js";
import type {
  ParseOptions,
  RecoveryResult,
  StreamRecord,
  TautValue,
} from "./types.js";

/**
 * Heuristic-free deterministic truncation recovery for TAUT v1.0 streams.
 * Any input missing the `@.` EOF sentinel returns `truncated: true` along with
 * all committed records prior to the cutoff.
 */
export function recover(
  input: string,
  options?: ParseOptions,
): RecoveryResult<TautValue> {
  return parseWithRecovery(input, options);
}

export interface StreamParserOptions extends ParseOptions {
  /**
   * Callback invoked immediately as each complete record (table row or kv entry)
   * is committed on a newline boundary.
   */
  readonly onRecord?: (record: StreamRecord) => void;
  /**
   * When `false`, discards raw committed lines from memory after emitting via
   * `onRecord`, enabling O(1) memory streaming on multi-megabyte streams.
   * Defaults to `true` so `snapshot()` / `finish()` return the full AST.
   */
  readonly retainBuffer?: boolean;
}

/**
 * Incremental line-oriented streaming parser for TAUT v1.0.
 * - Supports O(1)-memory incremental row emission via `onRecord` + `retainBuffer: false`
 *   (ideal for multi-megabyte streams and minimal Time-To-First-Record).
 * - Supports full AST recovery snapshots via `snapshot()` / `finish()` when `retainBuffer: true`.
 */
export class TautStreamParser {
  private readonly options: StreamParserOptions | undefined;
  private readonly retainBuffer: boolean;

  private fullBuffer = "";
  private pendingLine = "";

  // Lightweight incremental line-dispatch state for O(1) streaming emission
  private sawEof = false;
  private currentSection: string | null = null;
  private currentTableHeaderLine: string | null = null;
  private readonly tableHeaders = new Map<string, string>();
  private dictBlock = "";
  private inBody = false;
  private emittedCount = 0;

  constructor(options?: StreamParserOptions) {
    this.options = options;
    this.retainBuffer = options?.retainBuffer !== false;
  }

  /** Number of records emitted via `onRecord` so far. */
  public get recordCount(): number {
    return this.emittedCount;
  }

  /** Whether the `@.` EOF sentinel has been observed. */
  public get isComplete(): boolean {
    return this.sawEof;
  }

  /** Appends a UTF-8 text chunk and immediately emits any completed records. */
  public push(chunk: string): void {
    if (this.retainBuffer) {
      this.fullBuffer += chunk;
    }

    if (this.options?.onRecord === undefined && this.retainBuffer) {
      return;
    }

    let start = 0;
    const combined = this.pendingLine.length > 0 ? this.pendingLine + chunk : chunk;
    this.pendingLine = "";

    for (let i = 0; i < combined.length; i++) {
      if (combined.charCodeAt(i) === 10 /* \n */) {
        const line = combined.slice(start, i + 1);
        start = i + 1;
        this.processIncrementalLine(line);
      }
    }

    if (start < combined.length) {
      this.pendingLine = combined.slice(start);
    }
  }

  private processIncrementalLine(rawLine: string): void {
    const trimmed = rawLine.trim();
    if (trimmed.length === 0) return;

    const first = trimmed.charCodeAt(0);

    // Envelope (%)
    if (first === 37 /* % */ && !this.inBody) {
      return;
    }

    // Dictionary ($hash "...")
    if (first === 36 /* $ */ && !this.inBody) {
      this.dictBlock += rawLine;
      return;
    }

    // Structural directive (@)
    if (first === 64 /* @ */) {
      this.inBody = true;
      if (trimmed === "@.") {
        this.sawEof = true;
        this.currentSection = null;
        this.currentTableHeaderLine = null;
        return;
      }
      if (trimmed.startsWith("@=")) {
        this.currentSection = "@=";
        this.currentTableHeaderLine = null;
        if (this.options?.onRecord !== undefined && !trimmed.endsWith("|")) {
          const val = parseCore(`${this.dictBlock}${rawLine}@.\n`);
          this.emittedCount++;
          this.options.onRecord({ section: "@=", kind: "root", value: val });
        }
        return;
      }
      if (trimmed.endsWith("[+]")) {
        const sec = trimmed === "@[+]" ? "[]" : trimmed.slice(1, -3);
        this.currentSection = sec;
        this.currentTableHeaderLine = this.tableHeaders.get(sec) ?? null;
        return;
      }
      if (trimmed.endsWith("[.]")) {
        const sec = trimmed === "@[.]" ? "[]" : trimmed.slice(1, -3);
        this.currentSection = sec;
        this.currentTableHeaderLine = null;
        return;
      }
      const lastBracketIdx = trimmed.lastIndexOf("[");
      if (
        trimmed.endsWith("]") &&
        lastBracketIdx !== -1 &&
        !trimmed.endsWith("[]") &&
        !trimmed.endsWith("[+]") &&
        !trimmed.endsWith("[.]")
      ) {
        // Table header
        const sec = lastBracketIdx === 1 ? "[]" : trimmed.slice(1, lastBracketIdx);
        this.tableHeaders.set(sec, rawLine);
        this.currentTableHeaderLine = rawLine;
        this.currentSection = sec;
      } else {
        this.currentTableHeaderLine = null;
        this.currentSection = trimmed.slice(1);
      }
      return;
    }

    // Body line (table row or kv_line)
    this.inBody = true;
    const onRecord = this.options?.onRecord;
    if (onRecord === undefined) return;

    if (this.currentTableHeaderLine !== null) {
      // Parse single row in O(row_len) using the active table header + dict
      const miniDoc = `${this.dictBlock}${this.currentTableHeaderLine}${rawLine}@.\n`;
      const parsed = parseCore(miniDoc);
      let rowVal: TautValue = parsed;
      if (Array.isArray(parsed) && parsed.length > 0) {
        rowVal = parsed[0]!;
      } else if (typeof parsed === "object" && parsed !== null && !Array.isArray(parsed)) {
        let cur: unknown = parsed;
        while (typeof cur === "object" && cur !== null && !Array.isArray(cur)) {
          const keys = Object.keys(cur);
          if (keys.length === 0) break;
          cur = (cur as Record<string, unknown>)[keys[0]!];
        }
        if (Array.isArray(cur) && cur.length > 0) {
          rowVal = cur[0] as TautValue;
        }
      }
      this.emittedCount++;
      onRecord({
        section: this.currentSection,
        kind: "row",
        value: rowVal,
      });
    }
  }

  /**
   * Returns a deterministic recovery snapshot of all lines committed so far
   * without terminating the stream (requires `retainBuffer: true`).
   */
  public snapshot(): RecoveryResult<TautValue> {
    if (!this.retainBuffer) {
      return {
        value: null,
        meta: {},
        truncated: !this.sawEof,
        truncatedAt: this.sawEof ? null : this.pendingLine.length,
        activeSection: this.currentSection,
        error: null,
      };
    }
    return parseWithRecovery(this.fullBuffer, this.options);
  }

  /**
   * Finalizes the stream and returns the final recovery result.
   * `truncated` is `false` if and only if `@.` EOF sentinel was cleanly parsed.
   */
  public finish(): RecoveryResult<TautValue> {
    if (this.pendingLine.trim() === "@.") {
      this.sawEof = true;
      this.pendingLine = "";
      this.currentSection = null;
    }
    return this.snapshot();
  }

  /** Resets the internal stream state for reuse. */
  public reset(): void {
    this.fullBuffer = "";
    this.pendingLine = "";
    this.sawEof = false;
    this.currentSection = null;
    this.currentTableHeaderLine = null;
    this.tableHeaders.clear();
    this.dictBlock = "";
    this.inBody = false;
    this.emittedCount = 0;
  }
}
