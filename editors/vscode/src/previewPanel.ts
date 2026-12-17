import * as crypto from "node:crypto";
import * as vscode from "vscode";
import { buildPreviewModel, type PreviewModel } from "./services/previewModel.js";

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function createNonce(): string {
  return crypto.randomBytes(16).toString("base64url");
}

function serializeModelForScript(model: PreviewModel): string {
  // Escape </script> and HTML comment sequences safely inside <script>
  return JSON.stringify(model)
    .replace(/</g, "\\u003c")
    .replace(/>/g, "\\u003e")
    .replace(/&/g, "\\u0026");
}

export function renderPreviewHtml(
  webview: vscode.Webview,
  fileName: string,
  model: PreviewModel,
): string {
  const nonce = createNonce();
  const safeTitle = escapeHtml(fileName);
  const payload = serializeModelForScript(model);

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src ${webview.cspSource} 'nonce-${nonce}'; script-src 'nonce-${nonce}';" />
  <title>TAUT Preview — ${safeTitle}</title>
  <style nonce="${nonce}">
    :root {
      color-scheme: light dark;
      --bg: var(--vscode-editor-background);
      --fg: var(--vscode-editor-foreground);
      --muted: var(--vscode-descriptionForeground);
      --border: var(--vscode-panel-border, rgba(128, 128, 128, 0.25));
      --surface: var(--vscode-editorWidget-background, rgba(128, 128, 128, 0.08));
      --accent: var(--vscode-textLink-foreground, #3794ff);
      --ok: var(--vscode-testing-iconPassed, #3fb950);
      --warn: var(--vscode-editorWarning-foreground, #d29922);
      --err: var(--vscode-editorError-foreground, #f85149);
      --mono: var(--vscode-editor-font-family, ui-monospace, SFMono-Regular, Menlo, monospace);
    }
    * { box-sizing: border-box; }
    body {
      margin: 0;
      padding: 16px;
      background: var(--bg);
      color: var(--fg);
      font-family: var(--vscode-font-family, system-ui, -apple-system, sans-serif);
      font-size: 13px;
      line-height: 1.5;
    }
    .header {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      justify-content: space-between;
      gap: 10px;
      padding-bottom: 12px;
      border-bottom: 1px solid var(--border);
      margin-bottom: 14px;
    }
    .title-group {
      display: flex;
      align-items: center;
      gap: 8px;
      min-width: 0;
    }
    .filename {
      font-weight: 600;
      font-family: var(--mono);
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }
    .badge {
      display: inline-flex;
      align-items: center;
      padding: 2px 8px;
      border-radius: 999px;
      font-size: 11px;
      font-weight: 600;
      border: 1px solid var(--border);
      background: var(--surface);
    }
    .badge.valid { color: var(--ok); border-color: color-mix(in srgb, var(--ok) 45%, transparent); }
    .badge.truncated { color: var(--warn); border-color: color-mix(in srgb, var(--warn) 45%, transparent); }
    .badge.error { color: var(--err); border-color: color-mix(in srgb, var(--err) 45%, transparent); }
    .metrics {
      display: grid;
      grid-template-columns: repeat(auto-fit, minmax(130px, 1fr));
      gap: 8px;
      margin-bottom: 14px;
    }
    .metric-card {
      padding: 10px 12px;
      border: 1px solid var(--border);
      border-radius: 6px;
      background: var(--surface);
    }
    .metric-label {
      font-size: 11px;
      color: var(--muted);
      margin-bottom: 2px;
    }
    .metric-value {
      font-family: var(--mono);
      font-size: 14px;
      font-weight: 600;
    }
    .metric-sub {
      font-size: 11px;
      color: var(--muted);
    }
    .banner {
      padding: 10px 12px;
      border-radius: 6px;
      border: 1px solid var(--border);
      margin-bottom: 14px;
      font-family: var(--mono);
      font-size: 12px;
      white-space: pre-wrap;
    }
    .banner.error { border-color: var(--err); color: var(--err); }
    .banner.warn { border-color: var(--warn); color: var(--warn); }
    .tabs {
      display: flex;
      gap: 6px;
      border-bottom: 1px solid var(--border);
      margin-bottom: 12px;
    }
    .tab-btn {
      background: transparent;
      color: var(--muted);
      border: none;
      border-bottom: 2px solid transparent;
      padding: 6px 12px;
      cursor: pointer;
      font-size: 12px;
      font-weight: 600;
    }
    .tab-btn.active {
      color: var(--fg);
      border-bottom-color: var(--accent);
    }
    .tab-actions {
      margin-left: auto;
      display: flex;
      align-items: center;
      gap: 6px;
    }
    .action-btn {
      background: var(--surface);
      color: var(--fg);
      border: 1px solid var(--border);
      border-radius: 4px;
      padding: 4px 10px;
      cursor: pointer;
      font-size: 12px;
    }
    .action-btn:hover { border-color: var(--accent); }
    .panel { display: none; }
    .panel.active { display: block; }
    .section-block {
      margin-bottom: 16px;
      border: 1px solid var(--border);
      border-radius: 6px;
      overflow: hidden;
    }
    .section-title {
      padding: 8px 12px;
      background: var(--surface);
      border-bottom: 1px solid var(--border);
      font-family: var(--mono);
      font-size: 12px;
      font-weight: 600;
      display: flex;
      justify-content: space-between;
    }
    .table-wrap { overflow-x: auto; }
    table {
      width: 100%;
      border-collapse: collapse;
      font-family: var(--mono);
      font-size: 12px;
    }
    th, td {
      padding: 6px 10px;
      border-bottom: 1px solid var(--border);
      text-align: left;
      vertical-align: top;
      white-space: nowrap;
    }
    th { background: var(--surface); font-weight: 600; color: var(--muted); }
    .cell-absent {
      color: var(--muted);
      font-style: italic;
      opacity: 0.7;
    }
    .cell-null {
      color: var(--warn);
      font-style: italic;
    }
    .cell-number { color: var(--accent); }
    .cell-boolean { color: var(--ok); }
    .cell-blob { color: var(--accent); text-decoration: underline dotted; }
    .tree-root {
      font-family: var(--mono);
      font-size: 12px;
    }
    details.tree-node {
      margin-left: 14px;
    }
    details.tree-node > summary {
      cursor: pointer;
      list-style: disclosure-closed;
      padding: 2px 0;
    }
    details.tree-node[open] > summary {
      list-style: disclosure-open;
    }
    .tree-leaf {
      margin-left: 16px;
      padding: 2px 0;
    }
    .tree-key { color: var(--accent); }
    .tree-meta { color: var(--muted); font-size: 11px; }
    pre.json-view {
      margin: 0;
      padding: 12px;
      background: var(--surface);
      border: 1px solid var(--border);
      border-radius: 6px;
      font-family: var(--mono);
      font-size: 12px;
      overflow-x: auto;
      white-space: pre;
    }
    .dict-grid {
      display: grid;
      grid-template-columns: auto 1fr;
      gap: 4px 12px;
      padding: 10px 12px;
      font-family: var(--mono);
      font-size: 12px;
    }
    .empty-state {
      padding: 24px;
      text-align: center;
      color: var(--muted);
      border: 1px dashed var(--border);
      border-radius: 6px;
    }
  </style>
</head>
<body>
  <div class="header">
    <div class="title-group">
      <span class="filename">${safeTitle}</span>
      <span id="status-badge" class="badge"></span>
    </div>
  </div>

  <div id="banner-container"></div>
  <div id="metrics-container" class="metrics"></div>

  <div class="tabs">
    <button class="tab-btn active" data-tab="tables">Tables</button>
    <button class="tab-btn" data-tab="tree">Tree</button>
    <button class="tab-btn" data-tab="json">JSON</button>
    <button class="tab-btn" data-tab="dict">Dictionary</button>
    <div class="tab-actions">
      <button id="copy-json-btn" class="action-btn" type="button">Copy JSON</button>
    </div>
  </div>

  <div id="panel-tables" class="panel active"></div>
  <div id="panel-tree" class="panel"></div>
  <div id="panel-json" class="panel"></div>
  <div id="panel-dict" class="panel"></div>

  <script nonce="${nonce}">
    const vscode = acquireVsCodeApi();
    const model = ${payload};

    const statusBadge = document.getElementById("status-badge");
    const statusLabels = {
      valid: "Valid TAUT",
      truncated: "Truncated (Recovered)",
      error: "Syntax Error",
      empty: "Empty",
    };
    statusBadge.textContent = statusLabels[model.status] || model.status;
    statusBadge.classList.add(model.status);

    const bannerContainer = document.getElementById("banner-container");
    if (model.error) {
      const banner = document.createElement("div");
      banner.className = "banner " + (model.status === "truncated" ? "warn" : "error");
      const loc = model.error.line ? "Line " + model.error.line + ":" + model.error.column + " — " : "";
      const sectionHint = model.activeSection ? "\\nActive section: " + model.activeSection : "";
      banner.textContent = "[" + model.error.code + "] " + loc + model.error.message + sectionHint;
      bannerContainer.appendChild(banner);
    }

    const metricsContainer = document.getElementById("metrics-container");
    if (model.stats) {
      const sign = model.stats.tokenSavingsPct >= 0 ? "-" : "+";
      const pct = Math.abs(model.stats.tokenSavingsPct).toFixed(1) + "%";
      const cards = [
        {
          label: "Est. Tokens (o200k)",
          value: String(model.stats.tautTokens),
          sub: sign + pct + " vs JSON (" + model.stats.jsonMinTokens + ")",
        },
        {
          label: "UTF-8 Bytes",
          value: model.stats.tautBytes + " B",
          sub: "JSON min: " + model.stats.jsonMinBytes + " B",
        },
        {
          label: "Tables Extracted",
          value: String(model.tables.length),
          sub: model.tables.reduce((acc, t) => acc + t.rows.length, 0) + " total rows",
        },
        {
          label: "$hash Dictionary",
          value: String(model.dictEntries.length),
          sub: model.dictEntries.length > 0 ? "Interned strings" : "No aliases",
        },
      ];
      for (const card of cards) {
        const el = document.createElement("div");
        el.className = "metric-card";
        const l = document.createElement("div");
        l.className = "metric-label";
        l.textContent = card.label;
        const v = document.createElement("div");
        v.className = "metric-value";
        v.textContent = card.value;
        const s = document.createElement("div");
        s.className = "metric-sub";
        s.textContent = card.sub;
        el.append(l, v, s);
        metricsContainer.appendChild(el);
      }
    }

    // 1. Tables Panel
    const tablesPanel = document.getElementById("panel-tables");
    if (model.tables.length === 0) {
      const empty = document.createElement("div");
      empty.className = "empty-state";
      empty.textContent = model.data === null
        ? "Fix syntax errors to inspect tables."
        : "No tabular object arrays found in this document. Switch to Tree or JSON view.";
      tablesPanel.appendChild(empty);
    } else {
      for (const section of model.tables) {
        const block = document.createElement("div");
        block.className = "section-block";

        const header = document.createElement("div");
        header.className = "section-title";
        const pathSpan = document.createElement("span");
        pathSpan.textContent = section.path;
        const countSpan = document.createElement("span");
        countSpan.className = "tree-meta";
        countSpan.textContent = section.rows.length + " rows × " + section.columns.length + " cols";
        header.append(pathSpan, countSpan);

        const wrap = document.createElement("div");
        wrap.className = "table-wrap";
        const table = document.createElement("table");
        const thead = document.createElement("thead");
        const headRow = document.createElement("tr");
        for (const col of section.columns) {
          const th = document.createElement("th");
          th.textContent = col;
          headRow.appendChild(th);
        }
        thead.appendChild(headRow);

        const tbody = document.createElement("tbody");
        for (const row of section.rows) {
          const tr = document.createElement("tr");
          for (const cell of row) {
            const td = document.createElement("td");
            td.className = "cell-" + cell.kind;
            td.textContent = cell.display;
            if (cell.kind === "absent") {
              td.title = "Absent key (~)";
            } else if (cell.kind === "null") {
              td.title = "Explicit null";
            }
            tr.appendChild(td);
          }
          tbody.appendChild(tr);
        }

        table.append(thead, tbody);
        wrap.appendChild(table);
        block.append(header, wrap);
        tablesPanel.appendChild(block);
      }
    }

    // 2. Tree Panel
    const treePanel = document.getElementById("panel-tree");
    function renderTreeNode(key, value, depth) {
      if (value === null || typeof value !== "object") {
        const div = document.createElement("div");
        div.className = "tree-leaf";
        if (key !== null) {
          const k = document.createElement("span");
          k.className = "tree-key";
          k.textContent = key + ": ";
          div.appendChild(k);
        }
        const v = document.createElement("span");
        if (value === null) {
          v.className = "cell-null";
          v.textContent = "null";
        } else if (typeof value === "number") {
          v.className = "cell-number";
          v.textContent = String(value);
        } else if (typeof value === "boolean") {
          v.className = "cell-boolean";
          v.textContent = String(value);
        } else {
          v.textContent = JSON.stringify(value);
        }
        div.appendChild(v);
        return div;
      }

      const details = document.createElement("details");
      details.className = "tree-node";
      if (depth < 2) details.open = true;

      const summary = document.createElement("summary");
      if (key !== null) {
        const k = document.createElement("span");
        k.className = "tree-key";
        k.textContent = key + " ";
        summary.appendChild(k);
      }
      const meta = document.createElement("span");
      meta.className = "tree-meta";
      if (Array.isArray(value)) {
        meta.textContent = "[" + value.length + "]";
      } else {
        meta.textContent = "{" + Object.keys(value).length + "}";
      }
      summary.appendChild(meta);
      details.appendChild(summary);

      if (Array.isArray(value)) {
        value.forEach((item, idx) => {
          details.appendChild(renderTreeNode("[" + idx + "]", item, depth + 1));
        });
      } else {
        for (const [k, v] of Object.entries(value)) {
          details.appendChild(renderTreeNode(k, v, depth + 1));
        }
      }
      return details;
    }

    if (model.data === null) {
      const empty = document.createElement("div");
      empty.className = "empty-state";
      empty.textContent = "No parsed value available.";
      treePanel.appendChild(empty);
    } else {
      const root = document.createElement("div");
      root.className = "tree-root";
      root.appendChild(renderTreeNode("root", model.data, 0));
      treePanel.appendChild(root);
    }

    // 3. JSON Panel
    const jsonPanel = document.getElementById("panel-json");
    if (model.jsonText) {
      const pre = document.createElement("pre");
      pre.className = "json-view";
      pre.textContent = model.jsonText;
      jsonPanel.appendChild(pre);
    } else {
      const empty = document.createElement("div");
      empty.className = "empty-state";
      empty.textContent = "No JSON output available.";
      jsonPanel.appendChild(empty);
    }

    // 4. Dictionary Panel
    const dictPanel = document.getElementById("panel-dict");
    if (model.dictEntries.length === 0) {
      const empty = document.createElement("div");
      empty.className = "empty-state";
      empty.textContent = "No $hash value interning dictionary entries in this document.";
      dictPanel.appendChild(empty);
    } else {
      const block = document.createElement("div");
      block.className = "section-block";
      const grid = document.createElement("div");
      grid.className = "dict-grid";
      for (const entry of model.dictEntries) {
        const idEl = document.createElement("span");
        idEl.className = "tree-key";
        idEl.textContent = entry.id;
        const valEl = document.createElement("span");
        valEl.textContent = entry.value;
        grid.append(idEl, valEl);
      }
      block.appendChild(grid);
      dictPanel.appendChild(block);
    }

    // Default to Tree tab if no tables exist
    const buttons = Array.from(document.querySelectorAll(".tab-btn"));
    const panels = {
      tables: tablesPanel,
      tree: treePanel,
      json: jsonPanel,
      dict: dictPanel,
    };
    function activateTab(name) {
      for (const btn of buttons) {
        btn.classList.toggle("active", btn.dataset.tab === name);
      }
      for (const [k, panel] of Object.entries(panels)) {
        panel.classList.toggle("active", k === name);
      }
    }
    if (model.tables.length === 0 && model.data !== null) {
      activateTab("tree");
    }
    for (const btn of buttons) {
      btn.addEventListener("click", () => activateTab(btn.dataset.tab));
    }

    const copyBtn = document.getElementById("copy-json-btn");
    copyBtn.disabled = !model.jsonText;
    copyBtn.addEventListener("click", () => {
      if (model.jsonText) {
        vscode.postMessage({ type: "copyJson", text: model.jsonText });
      }
    });
  </script>
</body>
</html>`;
}

export class TautPreviewController {
  private panel: vscode.WebviewPanel | undefined;
  private targetUri: string | undefined;

  public openOrUpdate(document: vscode.TextDocument, coreOnly: boolean): void {
    const baseName = document.fileName.split(/[\\/]/).pop() ?? "untitled.taut";
    this.targetUri = document.uri.toString();

    if (!this.panel) {
      this.panel = vscode.window.createWebviewPanel(
        "taut.interactivePreview",
        `TAUT Preview: ${baseName}`,
        vscode.ViewColumn.Beside,
        {
          enableScripts: true,
          retainContextWhenHidden: true,
        },
      );

      this.panel.webview.onDidReceiveMessage(async (raw: unknown) => {
        if (
          raw &&
          typeof raw === "object" &&
          (raw as { type?: unknown }).type === "copyJson" &&
          typeof (raw as { text?: unknown }).text === "string"
        ) {
          await vscode.env.clipboard.writeText((raw as { text: string }).text);
          void vscode.window.showInformationMessage("Copied parsed JSON to clipboard.");
        }
      });

      this.panel.onDidDispose(() => {
        this.panel = undefined;
        this.targetUri = undefined;
      });
    } else {
      this.panel.title = `TAUT Preview: ${baseName}`;
      this.panel.reveal(vscode.ViewColumn.Beside, true);
    }

    this.render(document, coreOnly);
  }

  public syncIfOpen(document: vscode.TextDocument, coreOnly: boolean): void {
    if (!this.panel) return;
    if (this.targetUri !== undefined && this.targetUri !== document.uri.toString()) {
      return;
    }
    this.render(document, coreOnly);
  }

  private render(document: vscode.TextDocument, coreOnly: boolean): void {
    if (!this.panel) return;
    const baseName = document.fileName.split(/[\\/]/).pop() ?? "untitled.taut";
    const model = buildPreviewModel(document.getText(), { coreOnly });
    this.panel.title = `TAUT Preview: ${baseName}`;
    this.panel.webview.html = renderPreviewHtml(this.panel.webview, baseName, model);
  }

  public dispose(): void {
    this.panel?.dispose();
    this.panel = undefined;
  }
}
