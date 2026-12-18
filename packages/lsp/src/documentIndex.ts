import type { Range } from "./protocol.js";

export interface DirectiveEntry {
  readonly name: string;
  readonly value: string;
  readonly line: number;
  readonly range: Range;
}

export interface HashDefinition {
  readonly id: string;
  readonly value: string;
  readonly byteLength: number;
  readonly line: number;
  readonly keyRange: Range;
  readonly lineRange: Range;
}

export interface HashReference {
  readonly id: string;
  readonly line: number;
  readonly range: Range;
}

export interface BlobReference {
  readonly raw: string;
  readonly scheme: string;
  readonly identifier: string;
  readonly line: number;
  readonly range: Range;
}

export type SectionKind = "section" | "table" | "hybrid_add" | "hybrid_cursor" | "cursor" | "root_value";

export interface SectionEntry {
  readonly kind: SectionKind;
  readonly header: string;
  readonly path: string;
  readonly columns: readonly string[];
  readonly line: number;
  readonly range: Range;
}

export interface DocumentIndex {
  readonly lines: readonly string[];
  readonly directives: readonly DirectiveEntry[];
  readonly hashDefs: ReadonlyMap<string, HashDefinition>;
  readonly hashRefs: readonly HashReference[];
  readonly blobRefs: readonly BlobReference[];
  readonly sections: readonly SectionEntry[];
  readonly eofSentinel: { readonly line: number; readonly range: Range } | null;
}

const HASH_TOKEN_RE = /^\$[A-Za-z0-9_]+$/;
const BLOB_TOKEN_RE = /^&([a-z][a-z0-9+.-]*):(\S+)$/;

/**
 * Single-pass line scanner that indexes TAUT directives, $hash definitions/references,
 * @path sections/tables/cursors, &blob references, and the @. EOF sentinel.
 */
export function indexTautDocument(text: string): DocumentIndex {
  const lines = text.split(/\r?\n/);
  const directives: DirectiveEntry[] = [];
  const hashDefs = new Map<string, HashDefinition>();
  const hashRefs: HashReference[] = [];
  const blobRefs: BlobReference[] = [];
  const sections: SectionEntry[] = [];
  let eofSentinel: { readonly line: number; readonly range: Range } | null = null;

  let inMultiline = false;

  for (let lineIdx = 0; lineIdx < lines.length; lineIdx += 1) {
    const rawLine = lines[lineIdx] ?? "";
    const trimmed = rawLine.trim();

    // Multiline block lines start with '|'
    if (inMultiline) {
      if (rawLine.startsWith("|")) {
        continue;
      }
      inMultiline = false;
    }

    if (trimmed.length === 0) {
      continue;
    }

    const firstChar = trimmed[0];
    const leadOffset = rawLine.indexOf(trimmed);

    // EOF sentinel
    if (trimmed === "@.") {
      eofSentinel = {
        line: lineIdx,
        range: {
          start: { line: lineIdx, character: leadOffset },
          end: { line: lineIdx, character: leadOffset + 2 },
        },
      };
      break;
    }

    // Envelope directive: %name value
    if (firstChar === "%") {
      const spaceIdx = trimmed.indexOf(" ");
      const name = spaceIdx === -1 ? trimmed : trimmed.slice(0, spaceIdx);
      const value = spaceIdx === -1 ? "" : trimmed.slice(spaceIdx + 1).trim();
      directives.push({
        name,
        value,
        line: lineIdx,
        range: {
          start: { line: lineIdx, character: leadOffset },
          end: { line: lineIdx, character: leadOffset + trimmed.length },
        },
      });
      continue;
    }

    // $hash dictionary definition: $id value (or $id |)
    if (firstChar === "$") {
      const spaceIdx = trimmed.indexOf(" ");
      if (spaceIdx > 1) {
        const id = trimmed.slice(0, spaceIdx);
        const value = trimmed.slice(spaceIdx + 1);
        if (HASH_TOKEN_RE.test(id)) {
          if (value === "|") {
            inMultiline = true;
          }
          hashDefs.set(id, {
            id,
            value,
            byteLength: Buffer.byteLength(value, "utf8"),
            line: lineIdx,
            keyRange: {
              start: { line: lineIdx, character: leadOffset },
              end: { line: lineIdx, character: leadOffset + id.length },
            },
            lineRange: {
              start: { line: lineIdx, character: leadOffset },
              end: { line: lineIdx, character: leadOffset + trimmed.length },
            },
          });
          continue;
        }
      }
    }

    // Section / Table / Cursor header: @...
    if (firstChar === "@") {
      const entry = parseSectionHeader(trimmed, lineIdx, leadOffset);
      if (entry) {
        sections.push(entry);
        continue;
      }
    }

    // Key-value line with multiline marker
    if (trimmed.endsWith(" |") || trimmed.endsWith("=|")) {
      inMultiline = true;
    }

    // Scan unquoted tokens on this line for $hash and &blob references
    scanLineReferences(rawLine, lineIdx, hashRefs, blobRefs);
  }

  return {
    lines,
    directives,
    hashDefs,
    hashRefs,
    blobRefs,
    sections,
    eofSentinel,
  };
}

function parseSectionHeader(
  trimmed: string,
  line: number,
  leadOffset: number,
): SectionEntry | null {
  const range: Range = {
    start: { line, character: leadOffset },
    end: { line, character: leadOffset + trimmed.length },
  };

  if (trimmed === "@=" || trimmed.startsWith("@= ")) {
    return { kind: "root_value", header: trimmed, path: "@=", columns: [], line, range };
  }

  const bracketOpen = trimmed.indexOf("[");
  const bracketClose = trimmed.lastIndexOf("]");
  if (bracketOpen !== -1 && bracketClose > bracketOpen) {
    const path = trimmed.slice(0, bracketOpen);
    const inner = trimmed.slice(bracketOpen + 1, bracketClose).trim();
    if (inner === "") {
      return { kind: "cursor", header: trimmed, path, columns: [], line, range };
    }
    if (inner === "+") {
      return { kind: "hybrid_add", header: trimmed, path, columns: [], line, range };
    }
    if (inner === ".") {
      return { kind: "hybrid_cursor", header: trimmed, path, columns: [], line, range };
    }
    const columns = inner.split(/\s+/).filter((c) => c.length > 0);
    return { kind: "table", header: trimmed, path, columns, line, range };
  }

  return { kind: "section", header: trimmed, path: trimmed, columns: [], line, range };
}

function scanLineReferences(
  rawLine: string,
  line: number,
  hashRefs: HashReference[],
  blobRefs: BlobReference[],
): void {
  let i = 0;
  const len = rawLine.length;

  while (i < len) {
    const ch = rawLine[i];

    // Skip whitespace
    if (ch === " " || ch === "\t") {
      i += 1;
      continue;
    }

    // Skip quoted strings completely
    if (ch === '"') {
      i += 1;
      while (i < len) {
        if (rawLine[i] === "\\") {
          i += 2;
          continue;
        }
        if (rawLine[i] === '"') {
          i += 1;
          break;
        }
        i += 1;
      }
      continue;
    }

    // Read contiguous non-whitespace token
    const start = i;
    while (i < len && rawLine[i] !== " " && rawLine[i] !== "\t") {
      i += 1;
    }
    const token = rawLine.slice(start, i);

    if (token.startsWith("$") && HASH_TOKEN_RE.test(token)) {
      hashRefs.push({
        id: token,
        line,
        range: {
          start: { line, character: start },
          end: { line, character: i },
        },
      });
    } else if (token.startsWith("&")) {
      const m = BLOB_TOKEN_RE.exec(token);
      if (m && m[1] && m[2]) {
        blobRefs.push({
          raw: token,
          scheme: m[1],
          identifier: m[2],
          line,
          range: {
            start: { line, character: start },
            end: { line, character: i },
          },
        });
      }
    }
  }
}
