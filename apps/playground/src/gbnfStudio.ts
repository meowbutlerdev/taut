import {
  compileSchemaToGbnf,
  validateGbnf,
  type GbnfCompileOptions,
  type JsonSchema,
} from "@taut-format/schema-gbnf";

export interface SchemaPreset {
  readonly id: string;
  readonly label: string;
  readonly schema: JsonSchema;
}

export const SCHEMA_PRESETS: readonly SchemaPreset[] = [
  {
    id: "user-directory",
    label: "User Directory (Locked Table + PK)",
    schema: {
      title: "UserDirectory",
      type: "object",
      required: ["org", "users"],
      properties: {
        org: { type: "string" },
        users: {
          type: "array",
          minItems: 1,
          maxItems: 5,
          items: {
            type: "object",
            required: ["id", "name", "role"],
            properties: {
              id: { type: "integer", minimum: 1, "x-taut-pk": true },
              name: { type: "string" },
              role: { enum: ["admin", "dev", "ops", "viewer"] },
              active: { type: "boolean" },
              email: { type: ["string", "null"], format: "email" },
              tags: { type: "array", items: { enum: ["core", "infra", "ml", "web"] } },
            },
          },
        },
      },
    },
  },
  {
    id: "orders-cursor",
    label: "Orders (Cursor @orders[] + Sub-Table)",
    schema: {
      title: "OrderBatch",
      type: "object",
      required: ["store", "orders"],
      properties: {
        store: { type: "string" },
        orders: {
          type: "array",
          minItems: 1,
          items: {
            type: "object",
            required: ["orderId", "status", "items"],
            properties: {
              orderId: { type: "string", format: "uuid" },
              status: { enum: ["pending", "paid", "shipped", "cancelled"] },
              note: { type: "string", "x-taut-multiline": true },
              items: {
                type: "array",
                minItems: 1,
                items: {
                  type: "object",
                  required: ["sku", "qty", "price"],
                  properties: {
                    sku: { type: "string" },
                    qty: { type: "integer", minimum: 1 },
                    price: { type: "number" },
                  },
                },
              },
            },
          },
        },
      },
    },
  },
  {
    id: "recursive-tree",
    label: "Recursive Tree ($defs / $ref / allOf)",
    schema: {
      title: "DocumentTree",
      $defs: {
        Node: {
          type: "object",
          required: ["name"],
          properties: {
            name: { type: "string" },
            children: {
              type: "array",
              items: { $ref: "#/$defs/Node" },
            },
          },
        },
      },
      type: "object",
      required: ["createdAt", "tree"],
      properties: {
        createdAt: { type: "string", format: "date" },
        summary: { anyOf: [{ type: "string" }, { type: "null" }] },
        tree: { $ref: "#/$defs/Node" },
      },
    },
  },
];

function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className?: string,
  text?: string,
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

export interface GbnfStudioHandle {
  readonly root: HTMLElement;
  readonly topbarControls: HTMLElement;
  setVisible(visible: boolean): void;
}

export function createGbnfStudio(): GbnfStudioHandle {
  // Right-side topbar controls (mirrors Workbench's .controls: Preset + Secondary + Primary CTA)
  const topbarControls = el("div", "controls hidden");
  const presetLabel = el("label", "preset-label", "Schema");
  presetLabel.htmlFor = "gbnf-preset-select";
  const presetSelect = el("select");
  presetSelect.id = "gbnf-preset-select";
  presetSelect.setAttribute("aria-label", "Select sample JSON Schema");
  for (const p of SCHEMA_PRESETS) {
    const opt = document.createElement("option");
    opt.value = p.id;
    opt.textContent = p.label;
    presetSelect.appendChild(opt);
  }

  const btnDownload = el("button", "btn", "Download .gbnf");
  btnDownload.type = "button";
  const btnCopy = el("button", "btn btn-primary", "Copy GBNF");
  btnCopy.type = "button";
  topbarControls.append(presetLabel, presetSelect, btnDownload, btnCopy);

  const root = el("section", "gbnf-studio hidden");
  root.setAttribute("aria-label", "JSON Schema to TAUT GBNF Compiler");

  // Options & static validation strip (mirrors Workbench's compare-strip rhythm)
  const toolbar = el("div", "gbnf-toolbar");

  const leftWrap = el("div", "gbnf-toolbar-left");
  const hint = el(
    "span",
    "gbnf-hint",
    "Compile JSON Schema into a dedicated GBNF grammar for constrained LLM decoding",
  );

  const toggleWrap = el("div", "gbnf-toggles");
  const makeToggle = (id: string, labelText: string, checked: boolean): HTMLInputElement => {
    const lbl = el("label", "gbnf-toggle");
    const input = document.createElement("input");
    input.type = "checkbox";
    input.id = id;
    input.checked = checked;
    lbl.append(input, el("span", "", labelText));
    toggleWrap.appendChild(lbl);
    return input;
  };

  const optTypeHints = makeToggle("gbnf-opt-hints", "Type hints (:i/:s?)", true);
  const optEnvelope = makeToggle("gbnf-opt-env", "Envelope (%v)", false);
  const optMultiline = makeToggle("gbnf-opt-ml", "Multiline (|)", false);
  const optBare = makeToggle("gbnf-opt-bare", "Bare strings", false);

  leftWrap.append(hint, toggleWrap);

  const rightBadges = el("div", "gbnf-actions");
  const badgeValid = el("span", "badge", "VALID · 0 ERRORS");
  const badgeStats = el("span", "badge badge-muted", "0 rules · 0 B");
  rightBadges.append(badgeValid, badgeStats);

  toolbar.append(leftWrap, rightBadges);

  // Two-pane editor/output grid (fixed height matching main workbench)
  const grid = el("div", "gbnf-grid");

  // Left pane: JSON Schema input
  const schemaPane = el("section", "pane");
  const schemaHeader = el("div", "pane-header");
  const schemaTitle = el("div", "pane-title");
  schemaTitle.append(
    el("h2", "", "JSON Schema"),
    el("span", "pane-tag", "Input · Draft 2020-12 / Draft-07"),
  );
  const schemaStatus = el("span", "status", "Valid Schema");
  schemaHeader.append(schemaTitle, schemaStatus);
  const schemaTextarea = el("textarea");
  schemaTextarea.spellcheck = false;
  schemaTextarea.setAttribute("aria-label", "JSON Schema editor");
  schemaPane.append(schemaHeader, schemaTextarea);

  // Right pane: Compiled GBNF output
  const gbnfPane = el("section", "pane pane-human");
  const gbnfHeader = el("div", "pane-header");
  const gbnfTitle = el("div", "pane-title");
  gbnfTitle.append(
    el("h2", "", "Dedicated TAUT GBNF"),
    el("span", "pane-tag", "Output · llama.cpp · xgrammar · Outlines"),
  );
  const gbnfStatus = el("span", "status", "Compiled");
  gbnfHeader.append(gbnfTitle, gbnfStatus);
  const gbnfOutput = el("textarea");
  gbnfOutput.readOnly = true;
  gbnfOutput.spellcheck = false;
  gbnfOutput.setAttribute("aria-label", "Compiled TAUT GBNF output");
  gbnfPane.append(gbnfHeader, gbnfOutput);

  grid.append(schemaPane, gbnfPane);
  root.append(toolbar, grid);

  function compileNow(): void {
    try {
      const parsed = JSON.parse(schemaTextarea.value) as JsonSchema;
      const options: GbnfCompileOptions = {
        emitTypeHints: optTypeHints.checked,
        allowEnvelope: optEnvelope.checked,
        allowMultiline: optMultiline.checked,
        stringStyle: optBare.checked ? "bare-or-quoted" : "quoted",
      };
      const compiled = compileSchemaToGbnf(parsed, options);
      const report = validateGbnf(compiled.grammar);

      gbnfOutput.value = compiled.grammar;
      schemaStatus.textContent = "Valid Schema";
      schemaStatus.classList.remove("error");

      gbnfStatus.textContent = `${compiled.stats.tableCount} table(s) · ${compiled.stats.sectionCount} section(s)`;
      gbnfStatus.classList.remove("error");

      badgeStats.textContent = `${compiled.stats.ruleCount} rules · ${compiled.stats.byteLength.toLocaleString()} B`;
      badgeValid.classList.remove("error");
      if (report.valid) {
        badgeValid.textContent = "VALID · 0 ERRORS";
      } else {
        badgeValid.textContent = "STATIC ERROR";
        badgeValid.classList.add("error");
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      schemaStatus.textContent = msg;
      schemaStatus.classList.add("error");
      gbnfStatus.textContent = "Compile error";
      gbnfStatus.classList.add("error");
      badgeValid.textContent = "INVALID";
      badgeValid.classList.add("error");
    }
  }

  function loadSchemaPreset(id: string): void {
    const found = SCHEMA_PRESETS.find((p) => p.id === id) ?? SCHEMA_PRESETS[0]!;
    schemaTextarea.value = JSON.stringify(found.schema, null, 2);
    compileNow();
  }

  presetSelect.addEventListener("change", () => loadSchemaPreset(presetSelect.value));
  schemaTextarea.addEventListener("input", compileNow);
  optTypeHints.addEventListener("change", compileNow);
  optEnvelope.addEventListener("change", compileNow);
  optMultiline.addEventListener("change", compileNow);
  optBare.addEventListener("change", compileNow);

  btnCopy.addEventListener("click", async () => {
    try {
      await navigator.clipboard.writeText(gbnfOutput.value);
      const orig = btnCopy.textContent;
      btnCopy.textContent = "Copied";
      setTimeout(() => {
        btnCopy.textContent = orig;
      }, 1200);
    } catch {
      // Ignore in restricted clipboard contexts
    }
  });

  btnDownload.addEventListener("click", () => {
    const blob = new Blob([gbnfOutput.value], { type: "text/plain;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `${presetSelect.value || "schema"}.taut.gbnf`;
    a.click();
    URL.revokeObjectURL(url);
  });

  loadSchemaPreset(SCHEMA_PRESETS[0]!.id);

  return {
    root,
    topbarControls,
    setVisible(visible: boolean) {
      root.classList.toggle("hidden", !visible);
      topbarControls.classList.toggle("hidden", !visible);
    },
  };
}
