declare module "vscode" {
  export interface Disposable {
    dispose(): unknown;
  }

  export enum DiagnosticSeverity {
    Error = 0,
    Warning = 1,
    Information = 2,
    Hint = 3,
  }

  export enum ViewColumn {
    Active = -1,
    Beside = -2,
    One = 1,
    Two = 2,
    Three = 3,
  }

  export class Position {
    readonly line: number;
    readonly character: number;
    constructor(line: number, character: number);
  }

  export class Range {
    readonly start: Position;
    readonly end: Position;
    constructor(start: Position, end: Position);
    constructor(
      startLine: number,
      startCharacter: number,
      endLine: number,
      endCharacter: number,
    );
  }

  export class Selection extends Range {
    readonly isEmpty: boolean;
  }

  export class Diagnostic {
    range: Range;
    message: string;
    severity: DiagnosticSeverity;
    source?: string;
    code?: string | number;
    constructor(range: Range, message: string, severity?: DiagnosticSeverity);
  }

  export class TextEdit {
    static replace(range: Range, newText: string): TextEdit;
  }

  export interface Uri {
    readonly scheme: string;
    readonly path: string;
    readonly fsPath: string;
    toString(): string;
  }

  export interface TextLine {
    readonly lineNumber: number;
    readonly text: string;
    readonly range: Range;
  }

  export interface TextDocument {
    readonly uri: Uri;
    readonly fileName: string;
    readonly languageId: string;
    readonly lineCount: number;
    getText(range?: Range): string;
    lineAt(line: number): TextLine;
  }

  export interface TextEditor {
    readonly document: TextDocument;
    readonly selection: Selection;
    readonly viewColumn?: ViewColumn;
  }

  export interface TextDocumentChangeEvent {
    readonly document: TextDocument;
  }

  export interface DiagnosticCollection extends Disposable {
    set(uri: Uri, diagnostics: readonly Diagnostic[] | undefined): void;
    delete(uri: Uri): void;
    clear(): void;
  }

  export interface FormattingOptions {
    tabSize: number;
    insertSpaces: boolean;
  }

  export interface CancellationToken {
    readonly isCancellationRequested: boolean;
  }

  export interface DocumentFormattingEditProvider {
    provideDocumentFormattingEdits(
      document: TextDocument,
      options: FormattingOptions,
      token: CancellationToken,
    ): TextEdit[] | Promise<TextEdit[]>;
  }

  export interface Webview {
    html: string;
    readonly cspSource: string;
    onDidReceiveMessage(
      listener: (message: unknown) => unknown,
      thisArgs?: unknown,
      disposables?: Disposable[],
    ): Disposable;
    postMessage(message: unknown): Promise<boolean>;
  }

  export interface WebviewPanel extends Disposable {
    readonly webview: Webview;
    title: string;
    readonly visible: boolean;
    reveal(viewColumn?: ViewColumn, preserveFocus?: boolean): void;
    onDidDispose(
      listener: () => unknown,
      thisArgs?: unknown,
      disposables?: Disposable[],
    ): Disposable;
  }

  export interface WebviewOptions {
    readonly enableScripts?: boolean;
    readonly localResourceRoots?: readonly Uri[];
  }

  export interface WebviewPanelOptions {
    readonly retainContextWhenHidden?: boolean;
  }

  export interface WorkspaceConfiguration {
    get<T>(section: string): T | undefined;
    get<T>(section: string, defaultValue: T): T;
  }

  export interface ExtensionContext {
    readonly subscriptions: Disposable[];
  }

  export namespace env {
    export const clipboard: {
      writeText(value: string): Promise<void>;
    };
  }

  export namespace workspace {
    export const textDocuments: readonly TextDocument[];
    export function getConfiguration(section?: string): WorkspaceConfiguration;
    export function openTextDocument(options?: {
      language?: string;
      content?: string;
    }): Promise<TextDocument>;
    export function onDidOpenTextDocument(
      listener: (document: TextDocument) => unknown,
    ): Disposable;
    export function onDidChangeTextDocument(
      listener: (event: TextDocumentChangeEvent) => unknown,
    ): Disposable;
    export function onDidSaveTextDocument(
      listener: (document: TextDocument) => unknown,
    ): Disposable;
    export function onDidCloseTextDocument(
      listener: (document: TextDocument) => unknown,
    ): Disposable;
    export function onDidChangeConfiguration(
      listener: () => unknown,
    ): Disposable;
  }

  export namespace window {
    export const activeTextEditor: TextEditor | undefined;
    export function showTextDocument(
      document: TextDocument,
      column?: ViewColumn,
      preserveFocus?: boolean,
    ): Promise<TextEditor>;
    export function showInformationMessage(message: string): Promise<string | undefined>;
    export function showWarningMessage(message: string): Promise<string | undefined>;
    export function showErrorMessage(message: string): Promise<string | undefined>;
    export function createWebviewPanel(
      viewType: string,
      title: string,
      showOptions: ViewColumn,
      options?: WebviewPanelOptions & WebviewOptions,
    ): WebviewPanel;
    export function onDidChangeActiveTextEditor(
      listener: (editor: TextEditor | undefined) => unknown,
    ): Disposable;
  }

  export enum SymbolKind {
    Namespace = 2,
    Property = 6,
    Array = 17,
    Object = 18,
    Key = 19,
    Struct = 22,
  }

  export enum CompletionItemKind {
    Keyword = 13,
    Snippet = 14,
    Reference = 17,
    Constant = 20,
  }

  export class MarkdownString {
    value: string;
    constructor(value?: string, supportThemeIcons?: boolean);
  }

  export class Hover {
    contents: MarkdownString | string;
    range?: Range;
    constructor(contents: MarkdownString | string, range?: Range);
  }

  export class Location {
    uri: Uri;
    range: Range;
    constructor(uri: Uri, rangeOrPosition: Range | Position);
  }

  export class DocumentSymbol {
    name: string;
    detail: string;
    kind: SymbolKind;
    range: Range;
    selectionRange: Range;
    children: DocumentSymbol[];
    constructor(
      name: string,
      detail: string,
      kind: SymbolKind,
      range: Range,
      selectionRange: Range,
    );
  }

  export class CompletionItem {
    label: string;
    kind?: CompletionItemKind;
    detail?: string;
    documentation?: string | MarkdownString;
    insertText?: string;
    constructor(label: string, kind?: CompletionItemKind);
  }

  export interface HoverProvider {
    provideHover(
      document: TextDocument,
      position: Position,
      token: CancellationToken,
    ): Hover | null | undefined | Promise<Hover | null | undefined>;
  }

  export interface DefinitionProvider {
    provideDefinition(
      document: TextDocument,
      position: Position,
      token: CancellationToken,
    ): Location | Location[] | null | undefined | Promise<Location | Location[] | null | undefined>;
  }

  export interface DocumentSymbolProvider {
    provideDocumentSymbols(
      document: TextDocument,
      token: CancellationToken,
    ): DocumentSymbol[] | Promise<DocumentSymbol[]>;
  }

  export interface CompletionItemProvider {
    provideCompletionItems(
      document: TextDocument,
      position: Position,
      token: CancellationToken,
    ): CompletionItem[] | Promise<CompletionItem[]>;
  }

  export namespace languages {
    export function createDiagnosticCollection(name?: string): DiagnosticCollection;
    export function registerDocumentFormattingEditProvider(
      selector: string | { language: string },
      provider: DocumentFormattingEditProvider,
    ): Disposable;
    export function registerHoverProvider(
      selector: string | { language: string },
      provider: HoverProvider,
    ): Disposable;
    export function registerDefinitionProvider(
      selector: string | { language: string },
      provider: DefinitionProvider,
    ): Disposable;
    export function registerDocumentSymbolProvider(
      selector: string | { language: string },
      provider: DocumentSymbolProvider,
    ): Disposable;
    export function registerCompletionItemProvider(
      selector: string | { language: string },
      provider: CompletionItemProvider,
      ...triggerCharacters: string[]
    ): Disposable;
  }

  export namespace commands {
    export function registerCommand(
      command: string,
      callback: (...args: unknown[]) => unknown,
    ): Disposable;
    export function executeCommand<T = unknown>(
      command: string,
      ...rest: unknown[]
    ): Promise<T>;
  }
}
