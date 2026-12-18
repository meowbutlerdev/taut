import * as vscode from "vscode";
import {
  CompletionItemKind as LspCompletionItemKind,
  computeCompletion,
  computeDefinition,
  computeDocumentSymbols,
  computeHover,
  SymbolKind as LspSymbolKind,
  type Range as LspRange,
} from "@taut-format/lsp";
import { convertJsonToTaut, convertTautToJson } from "./services/converter.js";
import { analyzeDiagnostics, type DiagnosticSeverityLevel } from "./services/diagnostics.js";
import { formatTautDocument } from "./services/formatter.js";
import { TautPreviewController } from "./previewPanel.js";

const LANGUAGE_ID = "taut";

interface TautSettings {
  readonly intern: boolean;
  readonly coreOnly: boolean;
  readonly debounceMs: number;
}

function getSettings(): TautSettings {
  const cfg = vscode.workspace.getConfiguration("taut");
  return {
    intern: cfg.get<boolean>("format.intern", true),
    coreOnly: cfg.get<boolean>("diagnostics.coreOnly", false),
    debounceMs: cfg.get<number>("diagnostics.debounceMs", 150),
  };
}

function toVscodeSeverity(level: DiagnosticSeverityLevel): vscode.DiagnosticSeverity {
  switch (level) {
    case "error":
      return vscode.DiagnosticSeverity.Error;
    case "warning":
      return vscode.DiagnosticSeverity.Warning;
    case "info":
      return vscode.DiagnosticSeverity.Information;
  }
}

function fullDocumentRange(document: vscode.TextDocument): vscode.Range {
  const lastLine = Math.max(0, document.lineCount - 1);
  const lastChar = document.lineAt(lastLine).text.length;
  return new vscode.Range(0, 0, lastLine, lastChar);
}

export function activate(context: vscode.ExtensionContext): void {
  const diagnostics = vscode.languages.createDiagnosticCollection(LANGUAGE_ID);
  const preview = new TautPreviewController();
  const debounceTimers = new Map<string, ReturnType<typeof setTimeout>>();

  const runDiagnostics = (document: vscode.TextDocument): void => {
    if (document.languageId !== LANGUAGE_ID) return;
    const { coreOnly } = getSettings();
    const items = analyzeDiagnostics(document.getText(), { coreOnly });
    const vsDiagnostics = items.map((item) => {
      const range = new vscode.Range(
        item.startLine,
        item.startCharacter,
        item.endLine,
        item.endCharacter,
      );
      const diag = new vscode.Diagnostic(
        range,
        item.message,
        toVscodeSeverity(item.severity),
      );
      diag.source = "taut";
      diag.code = item.code;
      return diag;
    });
    diagnostics.set(document.uri, vsDiagnostics);
    preview.syncIfOpen(document, coreOnly);
  };

  const scheduleDiagnostics = (document: vscode.TextDocument): void => {
    if (document.languageId !== LANGUAGE_ID) return;
    const key = document.uri.toString();
    const existing = debounceTimers.get(key);
    if (existing) clearTimeout(existing);
    const { debounceMs } = getSettings();
    if (debounceMs <= 0) {
      runDiagnostics(document);
      return;
    }
    const handle = setTimeout(() => {
      debounceTimers.delete(key);
      runDiagnostics(document);
    }, debounceMs);
    debounceTimers.set(key, handle);
  };

  // Validate already-open TAUT documents on activation
  for (const doc of vscode.workspace.textDocuments) {
    if (doc.languageId === LANGUAGE_ID) {
      runDiagnostics(doc);
    }
  }

  // Document lifecycle hooks
  context.subscriptions.push(
    diagnostics,
    preview,
    vscode.workspace.onDidOpenTextDocument((doc) => runDiagnostics(doc)),
    vscode.workspace.onDidChangeTextDocument((event) =>
      scheduleDiagnostics(event.document),
    ),
    vscode.workspace.onDidSaveTextDocument((doc) => runDiagnostics(doc)),
    vscode.workspace.onDidCloseTextDocument((doc) => {
      const key = doc.uri.toString();
      const timer = debounceTimers.get(key);
      if (timer) {
        clearTimeout(timer);
        debounceTimers.delete(key);
      }
      diagnostics.delete(doc.uri);
    }),
    vscode.workspace.onDidChangeConfiguration(() => {
      for (const doc of vscode.workspace.textDocuments) {
        if (doc.languageId === LANGUAGE_ID) {
          runDiagnostics(doc);
        }
      }
    }),
    vscode.window.onDidChangeActiveTextEditor((editor) => {
      if (editor && editor.document.languageId === LANGUAGE_ID) {
        const { coreOnly } = getSettings();
        preview.syncIfOpen(editor.document, coreOnly);
      }
    }),
  );

  // Canonical Document Formatter (supports editor.formatOnSave)
  context.subscriptions.push(
    vscode.languages.registerDocumentFormattingEditProvider(LANGUAGE_ID, {
      provideDocumentFormattingEdits(document: vscode.TextDocument): vscode.TextEdit[] {
        const { intern } = getSettings();
        const result = formatTautDocument(document.getText(), { intern });
        if (!result.ok || !result.changed) {
          return [];
        }
        return [vscode.TextEdit.replace(fullDocumentRange(document), result.formatted)];
      },
    }),
  );

  // Shared @taut-format/lsp Language Intelligence (Hover, Definition, Outline, Completions)
  const toVscodeRange = (r: LspRange): vscode.Range =>
    new vscode.Range(r.start.line, r.start.character, r.end.line, r.end.character);

  const toVscodeSymbolKind = (kind: number): vscode.SymbolKind => {
    switch (kind) {
      case LspSymbolKind.Struct:
        return vscode.SymbolKind.Struct;
      case LspSymbolKind.Array:
        return vscode.SymbolKind.Array;
      case LspSymbolKind.Property:
        return vscode.SymbolKind.Property;
      case LspSymbolKind.Key:
        return vscode.SymbolKind.Key;
      default:
        return vscode.SymbolKind.Namespace;
    }
  };

  const toVscodeCompletionKind = (kind: number): vscode.CompletionItemKind => {
    switch (kind) {
      case LspCompletionItemKind.Reference:
        return vscode.CompletionItemKind.Reference;
      case LspCompletionItemKind.Constant:
        return vscode.CompletionItemKind.Constant;
      case LspCompletionItemKind.Snippet:
        return vscode.CompletionItemKind.Snippet;
      default:
        return vscode.CompletionItemKind.Keyword;
    }
  };

  context.subscriptions.push(
    vscode.languages.registerHoverProvider(LANGUAGE_ID, {
      provideHover(document, position) {
        const hover = computeHover(document.getText(), {
          line: position.line,
          character: position.character,
        });
        if (!hover) return null;
        return new vscode.Hover(
          new vscode.MarkdownString(hover.contents.value),
          hover.range ? toVscodeRange(hover.range) : undefined,
        );
      },
    }),
    vscode.languages.registerDefinitionProvider(LANGUAGE_ID, {
      provideDefinition(document, position) {
        const loc = computeDefinition(document.getText(), document.uri.toString(), {
          line: position.line,
          character: position.character,
        });
        if (!loc) return null;
        return new vscode.Location(document.uri, toVscodeRange(loc.range));
      },
    }),
    vscode.languages.registerDocumentSymbolProvider(LANGUAGE_ID, {
      provideDocumentSymbols(document) {
        return computeDocumentSymbols(document.getText()).map(
          (sym) =>
            new vscode.DocumentSymbol(
              sym.name,
              sym.detail ?? "",
              toVscodeSymbolKind(sym.kind),
              toVscodeRange(sym.range),
              toVscodeRange(sym.selectionRange),
            ),
        );
      },
    }),
    vscode.languages.registerCompletionItemProvider(
      LANGUAGE_ID,
      {
        provideCompletionItems(document, position) {
          return computeCompletion(document.getText(), {
            line: position.line,
            character: position.character,
          }).map((entry) => {
            const item = new vscode.CompletionItem(
              entry.label,
              toVscodeCompletionKind(entry.kind),
            );
            if (entry.detail) item.detail = entry.detail;
            if (entry.documentation) {
              item.documentation = new vscode.MarkdownString(entry.documentation.value);
            }
            if (entry.insertText) item.insertText = entry.insertText;
            return item;
          });
        },
      },
      "$",
      "%",
      "@",
    ),
  );

  // Command: Format Document
  context.subscriptions.push(
    vscode.commands.registerCommand("taut.formatDocument", async () => {
      const editor = vscode.window.activeTextEditor;
      if (!editor || editor.document.languageId !== LANGUAGE_ID) {
        void vscode.window.showWarningMessage("Open a .taut file to format it.");
        return;
      }
      const { intern } = getSettings();
      const result = formatTautDocument(editor.document.getText(), { intern });
      if (!result.ok) {
        void vscode.window.showErrorMessage(`TAUT format failed: ${result.error}`);
        return;
      }
      await vscode.commands.executeCommand("editor.action.formatDocument");
    }),
  );

  // Command: Convert JSON -> TAUT
  context.subscriptions.push(
    vscode.commands.registerCommand("taut.convertJsonToTaut", async () => {
      const editor = vscode.window.activeTextEditor;
      if (!editor) {
        void vscode.window.showWarningMessage("Open a JSON file or select JSON text first.");
        return;
      }
      const sourceText = editor.selection.isEmpty
        ? editor.document.getText()
        : editor.document.getText(editor.selection);
      const { intern } = getSettings();
      const result = convertJsonToTaut(sourceText, { intern });
      if (!result.ok) {
        void vscode.window.showErrorMessage(`JSON → TAUT failed: ${result.error}`);
        return;
      }
      const doc = await vscode.workspace.openTextDocument({
        language: LANGUAGE_ID,
        content: result.output,
      });
      await vscode.window.showTextDocument(doc, vscode.ViewColumn.Beside);
      const sign = result.stats.tokenSavingsPct >= 0 ? "-" : "+";
      void vscode.window.showInformationMessage(
        `Converted JSON → TAUT (${result.stats.tautTokens} est. tokens, ${sign}${Math.abs(result.stats.tokenSavingsPct).toFixed(1)}% vs JSON).`,
      );
    }),
  );

  // Command: Convert TAUT -> JSON
  context.subscriptions.push(
    vscode.commands.registerCommand("taut.convertTautToJson", async () => {
      const editor = vscode.window.activeTextEditor;
      if (!editor) {
        void vscode.window.showWarningMessage("Open a .taut file first.");
        return;
      }
      const sourceText = editor.selection.isEmpty
        ? editor.document.getText()
        : editor.document.getText(editor.selection);
      const { coreOnly } = getSettings();
      const result = convertTautToJson(sourceText, { indent: 2, coreOnly });
      if (!result.ok) {
        void vscode.window.showErrorMessage(`TAUT → JSON failed: ${result.error}`);
        return;
      }
      const doc = await vscode.workspace.openTextDocument({
        language: "json",
        content: result.output,
      });
      await vscode.window.showTextDocument(doc, vscode.ViewColumn.Beside);
    }),
  );

  // Command: Open Interactive Preview
  context.subscriptions.push(
    vscode.commands.registerCommand("taut.openPreview", () => {
      const editor = vscode.window.activeTextEditor;
      if (!editor || editor.document.languageId !== LANGUAGE_ID) {
        void vscode.window.showWarningMessage("Open a .taut file to launch the Interactive Preview.");
        return;
      }
      const { coreOnly } = getSettings();
      preview.openOrUpdate(editor.document, coreOnly);
    }),
  );
}

export function deactivate(): void {
  // All resources are cleaned up via context.subscriptions
}
