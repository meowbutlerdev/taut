import {
  format,
  parseCore,
  recover,
  stringify,
  TautError,
  type JsonValue,
} from "@taut-format/core";
import { computeFormatComparison, utf8Bytes } from "./compare";
import { createGbnfStudio } from "./gbnfStudio";
import { renderHumanView } from "./humanView";
import { PRESETS } from "./presets";
import "./style.css";

const presetSelect = document.getElementById("preset-select") as HTMLSelectElement;
const btnFormat = document.getElementById("btn-format") as HTMLButtonElement;
const btnCopy = document.getElementById("btn-copy") as HTMLButtonElement;
const jsonInput = document.getElementById("json-input") as HTMLTextAreaElement;
const tautInput = document.getElementById("taut-input") as HTMLTextAreaElement;
const humanView = document.getElementById("human-view") as HTMLDivElement;

const jsonStatus = document.getElementById("json-status") as HTMLSpanElement;
const tautStatus = document.getElementById("taut-status") as HTMLSpanElement;
const humanStatus = document.getElementById("human-status") as HTMLSpanElement;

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

/**
 * Progressively upgrades the static topbar & metrics strip into the
 * multi-format live wire comparison workbench via DOM APIs without modifying
 * index.html (preserving the Cloudflare Web Analytics beacon verbatim).
 */
function upgradePlaygroundChrome(): { mJsonPretty: HTMLSpanElement; mTiming: HTMLSpanElement } {
  const brand = document.querySelector(".topbar .brand");
  if (brand && !brand.querySelector(".version-pill")) {
    const pill = el("span", "version-pill", "Spec v1.1");
    const sub = brand.querySelector(".subtitle");
    if (sub) {
      sub.textContent = "Token-Aligned Unified Text workbench";
      brand.insertBefore(pill, sub);
    } else {
      brand.appendChild(pill);
    }
  }

  const controls = document.querySelector(".topbar .controls");
  if (controls) {
    const lbl = controls.querySelector(".preset-label");
    if (lbl) lbl.textContent = "Dataset";
    btnFormat.textContent = "Canonical format";
  }

  const topbar = document.querySelector(".topbar");
  const gbnfStudio = createGbnfStudio();
  if (topbar && !topbar.querySelector(".mode-tabs")) {
    const tabs = el("nav", "mode-tabs");
    tabs.setAttribute("aria-label", "Playground mode");
    const tabWorkbench = el("button", "mode-tab active", "Workbench");
    tabWorkbench.type = "button";
    const tabGbnf = el("button", "mode-tab", "Schema → GBNF");
    tabGbnf.type = "button";
    tabs.append(tabWorkbench, tabGbnf);

    if (controls) {
      topbar.insertBefore(tabs, controls);
      topbar.appendChild(gbnfStudio.topbarControls);
    } else {
      topbar.append(tabs, gbnfStudio.topbarControls);
    }

    document.body.appendChild(gbnfStudio.root);

    const setMode = (mode: "workbench" | "gbnf"): void => {
      const isGbnf = mode === "gbnf";
      tabWorkbench.classList.toggle("active", !isGbnf);
      tabGbnf.classList.toggle("active", isGbnf);
      if (controls) controls.classList.toggle("hidden", isGbnf);
      document.querySelector(".compare-strip")?.classList.toggle("hidden", isGbnf);
      document.querySelector(".workspace")?.classList.toggle("hidden", isGbnf);
      document.querySelector(".recovery-lab")?.classList.toggle("hidden", isGbnf);
      gbnfStudio.setVisible(isGbnf);
    };

    tabWorkbench.addEventListener("click", () => setMode("workbench"));
    tabGbnf.addEventListener("click", () => setMode("gbnf"));
  }

  const mJsonPretty = el("span", "meta-val", "—");
  mJsonPretty.id = "m-json-pretty";
  const mTiming = el("span", "meta-val", "—");
  mTiming.id = "m-timing";

  const metricsBar = document.querySelector<HTMLElement>(".metrics-bar");
  if (metricsBar) {
    metricsBar.className = "compare-strip";
    metricsBar.setAttribute("aria-label", "Multi-format byte and token comparison");
    metricsBar.replaceChildren();

    const head = el("div", "compare-head");
    const titleGroup = el("div", "compare-title-group");
    titleGroup.append(
      el("span", "compare-title", "Live wire comparison"),
      el("span", "compare-note", "UTF-8 bytes & est. o200k tokens vs JSON (min)"),
    );

    const meta = el("div", "compare-meta");
    const itemPretty = el("span", "meta-item");
    itemPretty.append(el("span", "meta-label", "JSON (pretty)"), mJsonPretty);
    const sep = el("span", "meta-sep", "·");
    sep.setAttribute("aria-hidden", "true");
    const itemTime = el("span", "meta-item");
    itemTime.append(el("span", "meta-label", "Round-trip"), mTiming);
    meta.append(itemPretty, sep, itemTime);
    head.append(titleGroup, meta);

    const grid = el("div", "compare-grid");
    grid.id = "compare-grid";

    const specs: Array<{ id: string; label: string; primary?: boolean; defaultDelta: string }> = [
      { id: "taut", label: "TAUT v1.0", primary: true, defaultDelta: "—" },
      { id: "json_min", label: "JSON (min)", defaultDelta: "baseline" },
      { id: "toon", label: "TOON", defaultDelta: "—" },
      { id: "yaml", label: "YAML", defaultDelta: "—" },
    ];

    for (const s of specs) {
      const card = el("article", s.primary ? "fmt-card fmt-primary" : "fmt-card");
      card.dataset["fmt"] = s.id;

      const row = el("div", "fmt-row");
      const name = el("span", "fmt-name", s.label);
      const delta = el("span", "fmt-delta fmt-delta-base", s.defaultDelta);
      delta.id = `cmp-${s.id}-delta`;
      row.append(name, delta);

      const figures = el("div", "fmt-figures");
      const tokens = el("span", "fmt-tokens", "—");
      tokens.id = `cmp-${s.id}-tokens`;
      const bytes = el("span", "fmt-bytes", "—");
      bytes.id = `cmp-${s.id}-bytes`;
      figures.append(tokens, bytes);

      const track = el("div", "fmt-bar-track");
      const fill = el("div", "fmt-bar-fill");
      fill.id = `cmp-${s.id}-bar`;
      track.append(fill);

      card.append(row, figures, track);
      grid.append(card);
    }

    metricsBar.append(head, grid);
  }

  return { mJsonPretty, mTiming };
}

const { mJsonPretty, mTiming } = upgradePlaygroundChrome();

const truncSlider = document.getElementById("trunc-slider") as HTMLInputElement;
const truncLabel = document.getElementById("trunc-label") as HTMLSpanElement;
const recState = document.getElementById("rec-state") as HTMLSpanElement;
const recStack = document.getElementById("rec-stack") as HTMLSpanElement;
const recOffset = document.getElementById("rec-offset") as HTMLSpanElement;
const recStream = document.getElementById("rec-stream") as HTMLPreElement;
const recOutput = document.getElementById("rec-output") as HTMLPreElement;

function setStatus(elNode: HTMLSpanElement, text: string, isError: boolean): void {
  elNode.textContent = text;
  elNode.classList.toggle("error", isError);
}

function formatDelta(pct: number): string {
  const rounded = Number(pct.toFixed(1));
  if (Math.abs(rounded) < 0.05) return "0.0%";
  return `${rounded > 0 ? "+" : ""}${rounded.toFixed(1)}%`;
}

function updateMetrics(value: JsonValue, tautText: string, ms: number): void {
  const prettyBytes = utf8Bytes(JSON.stringify(value, null, 2));
  mJsonPretty.textContent = `${prettyBytes.toLocaleString()} B`;
  mTiming.textContent = `${ms.toFixed(2)} ms`;

  const comparison = computeFormatComparison(value, tautText);
  const maxTokens = Math.max(1, ...comparison.map((c) => c.tokens));

  for (const item of comparison) {
    const tokensEl = document.getElementById(`cmp-${item.id}-tokens`);
    const bytesEl = document.getElementById(`cmp-${item.id}-bytes`);
    const deltaEl = document.getElementById(`cmp-${item.id}-delta`);
    const barEl = document.getElementById(`cmp-${item.id}-bar`) as HTMLDivElement | null;

    if (tokensEl) tokensEl.textContent = `${item.tokens.toLocaleString()} tok`;
    if (bytesEl) bytesEl.textContent = `${item.bytes.toLocaleString()} B`;
    if (deltaEl) {
      if (item.id === "json_min") {
        deltaEl.textContent = "baseline";
        deltaEl.className = "fmt-delta fmt-delta-base";
      } else {
        deltaEl.textContent = `${formatDelta(item.tokenDeltaVsJsonPct)} tok`;
        const cls =
          item.tokenDeltaVsJsonPct < -0.5
            ? "fmt-delta fmt-delta-good"
            : item.tokenDeltaVsJsonPct > 0.5
              ? "fmt-delta fmt-delta-high"
              : "fmt-delta fmt-delta-base";
        deltaEl.className = cls;
      }
    }
    if (barEl) {
      const widthPct = Math.max(4, Math.round((item.tokens / maxTokens) * 100));
      barEl.style.width = `${widthPct}%`;
    }
  }
}

function updateRecoveryLab(): void {
  const full = tautInput.value;
  truncSlider.max = String(full.length);
  const cut = Math.min(Number(truncSlider.value), full.length);
  const sliced = full.slice(0, cut);
  const pct = full.length > 0 ? Math.round((cut / full.length) * 100) : 100;

  truncLabel.textContent = `${cut}/${full.length} (${pct}%)`;
  recStream.textContent = sliced;

  const res = recover(sliced);
  const offset = res.truncatedAt ?? utf8Bytes(sliced);
  recOffset.textContent = `${offset} B`;
  recStack.textContent = `section: ${res.activeSection ?? "none"}`;

  recState.classList.remove("warn", "error");
  if (res.error) {
    const code = res.error instanceof TautError ? res.error.code : "ERROR";
    recState.textContent = `SYNTAX ERROR (${code})`;
    recState.classList.add("error");
    recOutput.textContent = res.error.message;
  } else if (res.truncated) {
    recState.textContent = "TRUNCATED · RECOVERED";
    recState.classList.add("warn");
    recOutput.textContent = JSON.stringify(res.value, null, 2);
  } else {
    recState.textContent = "COMPLETE (@.)";
    recOutput.textContent = JSON.stringify(res.value, null, 2);
  }
}

function syncFromHumanEdit(updated: JsonValue): void {
  const start = performance.now();
  const tautText = stringify(updated);
  const elapsed = performance.now() - start;

  jsonInput.value = JSON.stringify(updated, null, 2);
  tautInput.value = tautText;
  setStatus(jsonStatus, "Valid JSON", false);
  setStatus(tautStatus, "Canonical", false);
  setStatus(humanStatus, "Synced", false);
  updateMetrics(updated, tautText, elapsed);

  renderHumanView(humanView, updated, syncFromHumanEdit);

  truncSlider.max = String(tautText.length);
  truncSlider.value = String(tautText.length);
  updateRecoveryLab();
}

function syncFromJson(): void {
  try {
    const start = performance.now();
    const parsed = JSON.parse(jsonInput.value) as JsonValue;
    const tautText = stringify(parsed);
    const elapsed = performance.now() - start;

    tautInput.value = tautText;
    setStatus(jsonStatus, "Valid JSON", false);
    setStatus(tautStatus, "Canonical", false);
    setStatus(humanStatus, "Live sync", false);
    updateMetrics(parsed, tautText, elapsed);
    renderHumanView(humanView, parsed, syncFromHumanEdit);

    truncSlider.max = String(tautText.length);
    truncSlider.value = String(tautText.length);
    updateRecoveryLab();
  } catch (err) {
    setStatus(jsonStatus, err instanceof Error ? err.message : "Invalid JSON", true);
  }
}

function syncFromTaut(): void {
  try {
    const start = performance.now();
    const parsed = parseCore(tautInput.value);
    const elapsed = performance.now() - start;

    jsonInput.value = JSON.stringify(parsed, null, 2);
    setStatus(tautStatus, "Valid TAUT v1.0", false);
    setStatus(jsonStatus, "Valid JSON", false);
    setStatus(humanStatus, "Live sync", false);
    updateMetrics(parsed, tautInput.value, elapsed);
    renderHumanView(humanView, parsed, syncFromHumanEdit);

    truncSlider.max = String(tautInput.value.length);
    truncSlider.value = String(tautInput.value.length);
    updateRecoveryLab();
  } catch (err) {
    setStatus(tautStatus, err instanceof Error ? err.message : "Invalid TAUT", true);
    setStatus(humanStatus, "Waiting for valid TAUT", true);
    updateRecoveryLab();
  }
}

for (const preset of PRESETS) {
  const opt = document.createElement("option");
  opt.value = preset.id;
  opt.textContent = preset.label;
  presetSelect.appendChild(opt);
}

function loadPreset(id: string): void {
  const found = PRESETS.find((p) => p.id === id) ?? PRESETS[0]!;
  jsonInput.value = JSON.stringify(found.data, null, 2);
  syncFromJson();
}

presetSelect.addEventListener("change", () => loadPreset(presetSelect.value));
jsonInput.addEventListener("input", syncFromJson);
tautInput.addEventListener("input", syncFromTaut);
truncSlider.addEventListener("input", updateRecoveryLab);

btnFormat.addEventListener("click", () => {
  try {
    tautInput.value = format(tautInput.value);
    syncFromTaut();
    setStatus(tautStatus, "Canonical", false);
  } catch (err) {
    setStatus(tautStatus, err instanceof Error ? err.message : "Format failed", true);
  }
});

btnCopy.addEventListener("click", async () => {
  try {
    await navigator.clipboard.writeText(tautInput.value);
    const original = btnCopy.textContent;
    btnCopy.textContent = "Copied";
    setTimeout(() => {
      btnCopy.textContent = original;
    }, 1200);
  } catch {
    // Fallback ignored in restricted contexts
  }
});

loadPreset(PRESETS[0]!.id);
