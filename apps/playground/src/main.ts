import {
  format,
  parseCore,
  recover,
  stringify,
  TautError,
  type JsonValue,
} from "@taut/core";
import { renderHumanView } from "./humanView";
import { PRESETS } from "./presets";
import "./style.css";

const encoder = new TextEncoder();

const presetSelect = document.getElementById("preset-select") as HTMLSelectElement;
const btnFormat = document.getElementById("btn-format") as HTMLButtonElement;
const btnCopy = document.getElementById("btn-copy") as HTMLButtonElement;
const jsonInput = document.getElementById("json-input") as HTMLTextAreaElement;
const tautInput = document.getElementById("taut-input") as HTMLTextAreaElement;
const humanView = document.getElementById("human-view") as HTMLDivElement;

const jsonStatus = document.getElementById("json-status") as HTMLSpanElement;
const tautStatus = document.getElementById("taut-status") as HTMLSpanElement;
const humanStatus = document.getElementById("human-status") as HTMLSpanElement;

const mJsonPretty = document.getElementById("m-json-pretty") as HTMLSpanElement;
const mJsonMin = document.getElementById("m-json-min") as HTMLSpanElement;
const mTautBytes = document.getElementById("m-taut-bytes") as HTMLSpanElement;
const mSavings = document.getElementById("m-savings") as HTMLSpanElement;
const mTiming = document.getElementById("m-timing") as HTMLSpanElement;

const truncSlider = document.getElementById("trunc-slider") as HTMLInputElement;
const truncLabel = document.getElementById("trunc-label") as HTMLSpanElement;
const recState = document.getElementById("rec-state") as HTMLSpanElement;
const recStack = document.getElementById("rec-stack") as HTMLSpanElement;
const recOffset = document.getElementById("rec-offset") as HTMLSpanElement;
const recStream = document.getElementById("rec-stream") as HTMLPreElement;
const recOutput = document.getElementById("rec-output") as HTMLPreElement;

function byteLen(s: string): number {
  return encoder.encode(s).length;
}

function setStatus(el: HTMLSpanElement, text: string, isError: boolean): void {
  el.textContent = text;
  el.classList.toggle("error", isError);
}

function updateMetrics(value: JsonValue, tautText: string, ms: number): void {
  const prettyBytes = byteLen(JSON.stringify(value, null, 2));
  const minBytes = byteLen(JSON.stringify(value));
  const tautBytes = byteLen(tautText);
  const diffPct = prettyBytes > 0 ? ((tautBytes - prettyBytes) / prettyBytes) * 100 : 0;

  mJsonPretty.textContent = `${prettyBytes.toLocaleString()} B`;
  mJsonMin.textContent = `${minBytes.toLocaleString()} B`;
  mTautBytes.textContent = `${tautBytes.toLocaleString()} B`;
  mSavings.textContent = `${diffPct.toFixed(1)}% vs JSON`;
  mTiming.textContent = `${ms.toFixed(2)} ms`;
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
  const offset = res.truncatedAt ?? byteLen(sliced);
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
  setStatus(tautStatus, "Canonical Form", false);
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
    setStatus(tautStatus, "Canonical Form", false);
    setStatus(humanStatus, "Live Sync", false);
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
    setStatus(humanStatus, "Live Sync", false);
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
    setStatus(tautStatus, "Canonical Form", false);
  } catch (err) {
    setStatus(tautStatus, err instanceof Error ? err.message : "Format failed", true);
  }
});

btnCopy.addEventListener("click", async () => {
  try {
    await navigator.clipboard.writeText(tautInput.value);
    const original = btnCopy.textContent;
    btnCopy.textContent = "Copied!";
    setTimeout(() => {
      btnCopy.textContent = original;
    }, 1200);
  } catch {
    // Fallback ignored in restricted contexts
  }
});

loadPreset(PRESETS[0]!.id);
