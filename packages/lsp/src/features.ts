import { format, parse, parseWithRecovery, TautError } from "@taut-format/core";
import { indexTautDocument, type DocumentIndex } from "./documentIndex.js";
import {
  CompletionItemKind,
  DiagnosticSeverity,
  SymbolKind,
  type CompletionItem,
  type Diagnostic,
  type DocumentSymbol,
  type Hover,
  type Location,
  type Position,
  type Range,
  type TextEdit,
} from "./protocol.js";

export interface TautLspSettings {
  readonly formatIntern: boolean;
  readonly coreOnly: boolean;
}

export const DEFAULT_LSP_SETTINGS: TautLspSettings = {
  formatIntern: true,
  coreOnly: false,
};

function computeTokenRange(text: string, lineOneBased: number, colOneBased: number): Range {
  const lines = text.split(/\r?\n/);
  const maxLine = Math.max(0, lines.length - 1);
  const startLine = Math.min(Math.max(0, lineOneBased - 1), maxLine);
  const lineText = lines[startLine] ?? "";
  const startChar = Math.min(Math.max(0, colOneBased - 1), lineText.length);

  let endChar = startChar;
  if (startChar < lineText.length) {
    let cursor = startChar;
    while (cursor < lineText.length && lineText[cursor] !== " " && lineText[cursor] !== "\t") {
      cursor += 1;
    }
    endChar = Math.max(startChar + 1, cursor);
  }

  return {
    start: { line: startLine, character: startChar },
    end: { line: startLine, character: endChar },
  };
}

function positionInRange(pos: Position, range: Range): boolean {
  if (pos.line < range.start.line || pos.line > range.end.line) {
    return false;
  }
  if (pos.line === range.start.line && pos.character < range.start.character) {
    return false;
  }
  if (pos.line === range.end.line && pos.character > range.end.character) {
    return false;
  }
  return true;
}

/**
 * Validates a TAUT document and produces LSP 3.17 diagnostics.
 */
export function computeDiagnostics(
  text: string,
  settings: TautLspSettings = DEFAULT_LSP_SETTINGS,
): Diagnostic[] {
  if (text.trim().length === 0) {
    return [];
  }

  const diagnostics: Diagnostic[] = [];

  try {
    const parsed = parse(text, { coreOnly: settings.coreOnly });
    for (const warning of parsed.warnings) {
      diagnostics.push({
        range: {
          start: { line: 0, character: 0 },
          end: { line: 0, character: Math.min(1, text.length) },
        },
        severity: DiagnosticSeverity.Warning,
        code: "PARSE_WARNING",
        source: "taut",
        message: warning,
      });
    }
    return diagnostics;
  } catch (err) {
    if (err instanceof TautError) {
      const range = computeTokenRange(text, err.line, err.column);
      let message = err.message;
      if (err.code === "MISSING_EOF_SENTINEL") {
        const recovered = parseWithRecovery(text, { coreOnly: settings.coreOnly });
        if (recovered.truncated) {
          message = `${err.message} — Add '@.' on the final line to terminate the document.`;
        }
      }
      diagnostics.push({
        range,
        severity: DiagnosticSeverity.Error,
        code: err.code,
        source: "taut",
        message,
      });
      return diagnostics;
    }

    diagnostics.push({
      range: { start: { line: 0, character: 0 }, end: { line: 0, character: 1 } },
      severity: DiagnosticSeverity.Error,
      code: "UNKNOWN_ERROR",
      source: "taut",
      message: err instanceof Error ? err.message : String(err),
    });
    return diagnostics;
  }
}

/**
 * Formats a TAUT document into Canonical Form, returning a full-document TextEdit.
 * Returns an empty array if already canonical or if the buffer has syntax errors.
 */
export function computeFormatting(
  text: string,
  settings: TautLspSettings = DEFAULT_LSP_SETTINGS,
): TextEdit[] {
  if (text.trim().length === 0) {
    return [];
  }

  try {
    const formatted = format(text, { intern: settings.formatIntern });
    if (formatted === text) {
      return [];
    }
    const lines = text.split(/\r?\n/);
    const lastLineIdx = Math.max(0, lines.length - 1);
    const lastLineLen = (lines[lastLineIdx] ?? "").length;
    return [
      {
        range: {
          start: { line: 0, character: 0 },
          end: { line: lastLineIdx, character: lastLineLen },
        },
        newText: formatted,
      },
    ];
  } catch {
    return [];
  }
}

/**
 * Produces contextual Markdown hover info for $hash references, @path headers,
 * % envelope directives, &blob references, and the @. EOF sentinel.
 */
export function computeHover(
  text: string,
  position: Position,
  existingIndex?: DocumentIndex,
): Hover | null {
  const index = existingIndex ?? indexTautDocument(text);

  // 1. EOF sentinel
  if (index.eofSentinel && positionInRange(position, index.eofSentinel.range)) {
    return {
      range: index.eofSentinel.range,
      contents: {
        kind: "markdown",
        value:
          "**TAUT EOF Sentinel (`@.`)**\n\n2-byte deterministic end-of-document marker. Enables zero-crash truncation detection and recovery (`recover()`).",
      },
    };
  }

  // 2. $hash reference
  for (const ref of index.hashRefs) {
    if (positionInRange(position, ref.range)) {
      const def = index.hashDefs.get(ref.id);
      if (def) {
        const preview = def.value.length > 160 ? `${def.value.slice(0, 157)}...` : def.value;
        return {
          range: ref.range,
          contents: {
            kind: "markdown",
            value: `**Interned Value \`${def.id}\`** (${def.byteLength} bytes, defined at line ${def.line + 1})\n\n\`\`\`text\n${preview}\n\`\`\``,
          },
        };
      }
      return {
        range: ref.range,
        contents: {
          kind: "markdown",
          value: `**Unresolved Interned Reference \`${ref.id}\`**\n\nNo matching \`${ref.id} <value>\` definition found in this document.`,
        },
      };
    }
  }

  // 3. $hash definition key
  for (const def of index.hashDefs.values()) {
    if (positionInRange(position, def.keyRange)) {
      const refCount = index.hashRefs.filter((r) => r.id === def.id).length;
      return {
        range: def.keyRange,
        contents: {
          kind: "markdown",
          value: `**Interned Dictionary Entry \`${def.id}\`**\n\n- Bytes: \`${def.byteLength}\`\n- References in document: \`${refCount}\``,
        },
      };
    }
  }

  // 4. &blob reference
  for (const blob of index.blobRefs) {
    if (positionInRange(position, blob.range)) {
      return {
        range: blob.range,
        contents: {
          kind: "markdown",
          value: `**TAUT Layer 2 Blob Reference (\`${blob.raw}\`)**\n\n- Scheme: \`${blob.scheme}\`\n- Identifier: \`${blob.identifier}\``,
        },
      };
    }
  }

  // 5. % envelope directive
  for (const dir of index.directives) {
    if (positionInRange(position, dir.range)) {
      const desc = describeDirective(dir.name);
      return {
        range: dir.range,
        contents: {
          kind: "markdown",
          value: `**TAUT Envelope Directive \`${dir.name}\`**\n\n${desc}`,
        },
      };
    }
  }

  // 6. @path section / table / cursor header
  for (const sec of index.sections) {
    if (positionInRange(position, sec.range)) {
      return {
        range: sec.range,
        contents: {
          kind: "markdown",
          value: describeSection(sec),
        },
      };
    }
  }

  return null;
}

function describeDirective(name: string): string {
  switch (name) {
    case "%v":
      return "Declares the TAUT specification version (e.g., `%v 1`).";
    case "%mode":
      return "Sets document processing mode (`%mode patch` enables incremental RFC-style upsert/delete patches).";
    case "%count":
      return "Optional Layer 2 expected record count metadata for integrity checks.";
    case "%schema":
      return "Optional Layer 2 schema identifier reference.";
    default:
      return "Layer 2 envelope metadata header.";
  }
}

function describeSection(sec: DocumentIndex["sections"][number]): string {
  switch (sec.kind) {
    case "table": {
      const cols = sec.columns
        .map((col) => {
          const isPk = col.includes("!");
          return `- \`${col}\`${isPk ? " *(primary key)*" : ""}`;
        })
        .join("\n");
      return `**TAUT Table Header \`${sec.path}\`** (${sec.columns.length} columns)\n\n${cols}`;
    }
    case "hybrid_add":
      return `**TAUT v1.1 Hybrid Table Extension (\`${sec.path}[+]\`)**\n\nAppends nested sub-section fields onto the current hybrid table row.`;
    case "hybrid_cursor":
      return `**TAUT v1.1 Hybrid Table Cursor (\`${sec.path}[.]\`)**\n\nResumes tabular rows inside a hybrid table.`;
    case "cursor":
      return `**TAUT Array Element Cursor (\`${sec.path}[]\`)**\n\nStarts a new element in array \`${sec.path}\`.`;
    case "root_value":
      return "**TAUT Root Scalar/Container (`@=`)**\n\nRepresents a top-level primitive, empty object, or root value.";
    default:
      return `**TAUT Object Section (\`${sec.path}\`)**\n\nClosing-brace-free flat path section.`;
  }
}

/**
 * Extracts DocumentSymbol outline for breadcrumbs and Go-to-Symbol navigation.
 */
export function computeDocumentSymbols(
  text: string,
  existingIndex?: DocumentIndex,
): DocumentSymbol[] {
  const index = existingIndex ?? indexTautDocument(text);
  const symbols: DocumentSymbol[] = [];

  for (const dir of index.directives) {
    symbols.push({
      name: dir.name,
      ...(dir.value ? { detail: dir.value } : {}),
      kind: SymbolKind.Key,
      range: dir.range,
      selectionRange: dir.range,
    });
  }

  for (const def of index.hashDefs.values()) {
    const detail = def.value.length > 48 ? `${def.value.slice(0, 45)}...` : def.value;
    symbols.push({
      name: def.id,
      detail,
      kind: SymbolKind.Property,
      range: def.lineRange,
      selectionRange: def.keyRange,
    });
  }

  for (const sec of index.sections) {
    const kind =
      sec.kind === "table" || sec.kind === "hybrid_add" || sec.kind === "hybrid_cursor"
        ? SymbolKind.Struct
        : sec.kind === "cursor"
          ? SymbolKind.Array
          : SymbolKind.Namespace;
    const detail =
      sec.kind === "table" ? `${sec.columns.length} cols` : sec.kind === "cursor" ? "array item" : undefined;

    symbols.push({
      name: sec.header,
      ...(detail !== undefined ? { detail } : {}),
      kind,
      range: sec.range,
      selectionRange: sec.range,
    });
  }

  return symbols;
}

/**
 * Resolves Go-to-Definition for $hash references -> their $hash definition line.
 */
export function computeDefinition(
  text: string,
  uri: string,
  position: Position,
  existingIndex?: DocumentIndex,
): Location | null {
  const index = existingIndex ?? indexTautDocument(text);

  for (const ref of index.hashRefs) {
    if (positionInRange(position, ref.range)) {
      const def = index.hashDefs.get(ref.id);
      if (def) {
        return {
          uri,
          range: def.keyRange,
        };
      }
    }
  }

  return null;
}

/**
 * Context-aware completions for % directives, @. EOF sentinel, and defined $hash keys.
 */
export function computeCompletion(
  text: string,
  position: Position,
  existingIndex?: DocumentIndex,
): CompletionItem[] {
  const index = existingIndex ?? indexTautDocument(text);
  const lineText = index.lines[position.line] ?? "";
  const prefix = lineText.slice(0, position.character);
  const trimmedPrefix = prefix.trimStart();

  // Triggered on $hash reference
  const lastWordMatch = /([^\s]*)$/.exec(prefix);
  const currentWord = lastWordMatch ? lastWordMatch[1] ?? "" : "";

  if (currentWord.startsWith("$")) {
    const items: CompletionItem[] = [];
    for (const def of index.hashDefs.values()) {
      if (def.id.startsWith(currentWord)) {
        const preview = def.value.length > 60 ? `${def.value.slice(0, 57)}...` : def.value;
        items.push({
          label: def.id,
          kind: CompletionItemKind.Reference,
          detail: preview,
          documentation: {
            kind: "markdown",
            value: `Interned value (${def.byteLength} bytes, line ${def.line + 1}):\n\n\`${preview}\``,
          },
        });
      }
    }
    return items;
  }

  // Line-start % directives
  if (trimmedPrefix.startsWith("%")) {
    return [
      {
        label: "%v 1",
        kind: CompletionItemKind.Keyword,
        detail: "TAUT specification version header",
        insertText: "%v 1",
      },
      {
        label: "%mode patch",
        kind: CompletionItemKind.Keyword,
        detail: "Enable Layer 2 incremental patch mode",
        insertText: "%mode patch",
      },
      {
        label: "%count",
        kind: CompletionItemKind.Keyword,
        detail: "Expected record count metadata",
        insertText: "%count ",
      },
    ];
  }

  // Line-start @ sentinel
  if (trimmedPrefix.startsWith("@")) {
    const items: CompletionItem[] = [
      {
        label: "@.",
        kind: CompletionItemKind.Constant,
        detail: "TAUT EOF sentinel (required at document end)",
        insertText: "@.",
      },
    ];
    return items;
  }

  return [];
}
