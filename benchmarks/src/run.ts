import { writeFileSync } from "node:fs";
import { cpus } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { runAxisDiff } from "./axis_diff.js";
import { runAxisFidelity } from "./axis_fidelity.js";
import { runAxisPerf } from "./axis_perf.js";
import { loadOptionalTokenizers, runAxisTokens, type TokenTotals } from "./axis_tokens.js";
import { runAxisTruncation } from "./axis_truncation.js";
import { getBenchmarkDatasets } from "./datasets.js";

const __dirname = dirname(fileURLToPath(import.meta.url));
const RESULTS_PATH = join(__dirname, "../RESULTS.md");

function pctDelta(tautVal: number, baseline: number): string {
  if (baseline === 0) return "0.0%";
  const pct = ((tautVal - baseline) / baseline) * 100;
  return `${pct >= 0 ? "+" : ""}${pct.toFixed(1)}%`;
}

function fmtInt(n: number): string {
  return n.toLocaleString("en-US");
}

function formatTotalRow(
  label: string,
  totals: Record<string, TokenTotals>,
  field: "o200k" | "cl100k" | "bytes",
): string {
  const t = totals["taut"]![field];
  const cell = (id: string): string => {
    const v = totals[id]![field];
    return `${fmtInt(v)} (${pctDelta(t, v)})`;
  };
  return `| **${label}** | **${fmtInt(t)}** | ${cell("json_min")} | ${cell("json_pretty")} | ${cell("toon")} | ${cell("yaml")} | N/A | N/A | ${cell("xml")} | N/A | N/A |`;
}

function formatExtraTotalRow(
  label: string,
  totals: Record<string, TokenTotals>,
  extraId: string,
): string {
  const t = totals["taut"]!.extra[extraId] ?? 0;
  const cell = (id: string): string => {
    const v = totals[id]!.extra[extraId] ?? 0;
    return `${fmtInt(v)} (${pctDelta(t, v)})`;
  };
  return `| **${label}** | **${fmtInt(t)}** | ${cell("json_min")} | ${cell("json_pretty")} | ${cell("toon")} | ${cell("yaml")} | N/A | N/A | ${cell("xml")} | N/A | N/A |`;
}

async function main(): Promise<void> {
  const datasets = getBenchmarkDatasets();
  const dsCount = datasets.length;
  const syntheticCount = datasets.filter((d) => d.category === "synthetic").length;
  const realWorldCount = datasets.filter((d) => d.category === "real-world").length;
  const cpuModel = cpus()[0]?.model.trim() ?? "unknown";
  const extraTokenizers = await loadOptionalTokenizers();

  console.log("Running Axis 1: Token & Size Efficiency...");
  const tokens = runAxisTokens(datasets, extraTokenizers);

  console.log("Running Axis 2: Streaming & Truncation Recovery...");
  const truncation = runAxisTruncation();

  console.log("Running Axis 3: Zero-Noise Git Diff...");
  const diffs = runAxisDiff();

  console.log("Running Axis 4: Parsing & Serialization Performance...");
  const perf = runAxisPerf();

  console.log("Running Axis 5 & 6-A: Lossless Fidelity & GBNF Metrics...");
  const { matrix, gbnf } = runAxisFidelity();

  const md: string[] = [];
  md.push("# TAUT Benchmark Results");
  md.push("");
  md.push("- **Spec:** `v1.1` (Hybrid Table + Tail Sub-Section, `%v 1`-compatible)");
  md.push(`- **Generated:** ${new Date().toISOString().slice(0, 10)}`);
  md.push(`- **Runtime:** Node ${process.version} (${process.platform} ${process.arch}, ${cpuModel})`);
  const tokHeader = [
    "`o200k_base` (GPT-4o / o1 / o3)",
    "`cl100k_base` (GPT-4)",
    ...extraTokenizers.map((et) => et.label),
  ].join(", ");
  md.push(`- **Tokenizers:** ${tokHeader}`);
  md.push(`- **Datasets:** ${dsCount} total (${syntheticCount} synthetic + ${realWorldCount} real-world open-source fixtures)`);
  md.push("- **Headline Comparison:** `TAUT` vs. `JSON (min / pretty)`, `TOON`, `JSONL`, `YAML`, `TOML`, `XML (min)`, `CSV/TSV (Flat Lower Bound)`");
  md.push("");

  // Axis 1
  md.push("## 1. Token & Size Efficiency (`o200k_base`)");
  md.push("");
  md.push("| Dataset | TAUT | JSON (min) | JSON (pretty) | TOON | YAML | TOML | JSONL | XML (min) | CSV (Ref) | TSV (Ref) |");
  md.push("| :--- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |");
  for (const row of tokens.rows) {
    const fmt = (id: string): string => {
      const c = row.cells[id]!;
      return c.supported ? fmtInt(c.o200k) : "N/A";
    };
    md.push(
      `| ${row.dataset.name} | **${fmt("taut")}** | ${fmt("json_min")} | ${fmt("json_pretty")} | ${fmt("toon")} | ${fmt("yaml")} | ${fmt("toml")} | ${fmt("jsonl")} | ${fmt("xml")} | ${fmt("csv")} | ${fmt("tsv")} |`,
    );
  }
  md.push(formatTotalRow(`Synthetic ${syntheticCount} Datasets Subtotal (\`o200k_base\`)`, tokens.totalsSynthetic, "o200k"));
  md.push(formatTotalRow(`Real-World ${realWorldCount} Fixtures Subtotal (\`o200k_base\`)`, tokens.totalsRealWorld, "o200k"));
  md.push(formatTotalRow(`All ${dsCount} Datasets Total (\`o200k_base\`)`, tokens.totalsUniversal, "o200k"));
  md.push(formatTotalRow(`All ${dsCount} Datasets Total (\`cl100k_base\`)`, tokens.totalsUniversal, "cl100k"));
  for (const et of extraTokenizers) {
    md.push(formatExtraTotalRow(`All ${dsCount} Datasets Total (${et.label})`, tokens.totalsUniversal, et.id));
  }
  md.push(formatTotalRow(`All ${dsCount} Datasets Total (UTF-8 Bytes)`, tokens.totalsUniversal, "bytes"));

  const fTaut = tokens.totalsFlat["taut"]!;
  const fJsonl = tokens.totalsFlat["jsonl"]!;
  const fCsv = tokens.totalsFlat["csv"]!;
  const fTsv = tokens.totalsFlat["tsv"]!;
  md.push("");
  md.push(
    `> **Flat Table Datasets (1, 2, 4) Total (\`o200k_base\`):** TAUT **${fmtInt(fTaut.o200k)}** vs. JSONL ${fmtInt(fJsonl.o200k)} (${pctDelta(fTaut.o200k, fJsonl.o200k)}) · CSV ${fmtInt(fCsv.o200k)} (${pctDelta(fTaut.o200k, fCsv.o200k)}) · TSV ${fmtInt(fTsv.o200k)} (${pctDelta(fTaut.o200k, fTsv.o200k)})`,
  );
  md.push("");

  // Axis 2
  md.push("## 2. Streaming & Truncation Recovery (10% / 25% / 50% / 75% / 90% + Newline Cutoff)");
  md.push("");
  md.push("| Format | Crash Rate | Avg Valid Records Recovered | Newline-Boundary Cutoff Detected | Mid-Stream Syntax Error Detected | 10k-Row TTFR (µs, median) |");
  md.push("| :--- | ---: | ---: | :---: | :---: | ---: |");
  for (const r of truncation) {
    md.push(
      `| ${r.format} | ${r.crashRatePct.toFixed(0)}% | ${r.avgRecoveredPct.toFixed(1)}% | ${r.newlineCutoffDetected ? "PASS" : "FAIL"} | ${r.midStreamErrorDetected ? "PASS" : "FAIL"} | ${r.ttfrUs10kRows !== null ? r.ttfrUs10kRows.toFixed(1) : "N/A"} |`,
    );
  }
  md.push("");

  // Axis 3
  md.push("## 3. Zero-Noise Git Diff (Changed Lines / Changed Chars)");
  md.push("");
  md.push("| Scenario | TAUT | JSON (pretty) | JSON (min) | YAML | TOML | TOON | XML (pretty) |");
  md.push("| :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: |");
  for (const sc of diffs) {
    const cell = (k: string): string => {
      const m = sc.metrics[k];
      return m !== null && m !== undefined ? `${m.linesChanged}L / ${m.charsChanged}c` : "N/A";
    };
    md.push(
      `| ${sc.scenario} | **${cell("taut")}** | ${cell("json_pretty")} | ${cell("json_min")} | ${cell("yaml")} | ${cell("toml")} | ${cell("toon")} | ${cell("xml")} |`,
    );
  }
  md.push("");

  // Axis 4
  md.push("## 4. Parsing & Serialization Performance");
  md.push("");
  md.push("### 4-1. Throughput (Identical 1,500-Row Dataset, Warmed Median)");
  md.push("");
  md.push("| Format | Runtime | Payload (KB) | Parse (ms/op) | Parse (MB/s) | Stringify (ms/op) | Stringify (MB/s) |");
  md.push("| :--- | :--- | ---: | ---: | ---: | ---: | ---: |");
  for (const r of perf.throughput) {
    md.push(
      `| ${r.label} | ${r.runtime} | ${r.payloadKb.toFixed(1)} | ${r.parseMs.toFixed(2)} | ${r.parseMbPerSec.toFixed(1)} | ${r.stringifyMs.toFixed(2)} | ${r.stringifyMbPerSec.toFixed(1)} |`,
    );
  }
  const ir = perf.internedThroughput;
  md.push("");
  md.push(
    `> **Repeated-String Interning Workload (\`${ir.label}\`, ${ir.payloadKb.toFixed(1)} KB):** Parse **${ir.parseMs.toFixed(2)} ms** (${ir.parseMbPerSec.toFixed(1)} MB/s) · Stringify **${ir.stringifyMs.toFixed(2)} ms** (${ir.stringifyMbPerSec.toFixed(1)} MB/s).`,
  );
  md.push("");
  md.push("### 4-2. TAUT $O(N)$ Linearity & 10 MB Streaming Peak Heap");
  md.push("");
  md.push("| Scale | Rows | Payload Size (bytes) | Parse Time (ms) | Throughput (MB/s) |");
  md.push("| :--- | ---: | ---: | ---: | ---: |");
  for (const pt of perf.linearity) {
    md.push(`| ${pt.label} | ${fmtInt(pt.rows)} | ${fmtInt(pt.payloadBytes)} | ${pt.parseMs.toFixed(2)} | ${pt.mbPerSec.toFixed(1)} |`);
  }
  md.push("");
  md.push(
    `> **10 MB Incremental Streaming (\`TautStreamParser\`, \`retainBuffer: false\`):** Emitted **${fmtInt(perf.stream10MbRecords)} rows**, heap delta **${perf.stream10MbPeakHeapMb.toFixed(2)} MB** (${perf.gcExposed ? "`--expose-gc` active" : "unforced GC"}).`,
  );
  md.push("");

  // Axis 5
  md.push("## 5. Lossless Fidelity Matrix (JSON 1:1)");
  md.push("");
  md.push("| Check | TAUT | JSON | YAML | TOML | TOON | XML | CSV |");
  md.push("| :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: |");
  for (const row of matrix) {
    const b = (k: string): string => (row.results[k] ? "PASS" : "FAIL");
    md.push(
      `| ${row.check} | **${b("taut")}** | ${b("json")} | ${b("yaml")} | ${b("toml")} | ${b("toon")} | ${b("xml")} | ${b("csv")} |`,
    );
  }
  md.push("");

  // Axis 6-A
  md.push("## 6. Constrained Decoding Grammar Footprint (`spec/taut.gbnf`)");
  md.push("");
  md.push(`- **Rules:** ${gbnf.rules} pure CFG productions (0 indentation-sensitive rules)`);
  md.push(`- **Size:** ${fmtInt(gbnf.bytes)} bytes (${gbnf.lines} lines, ${fmtInt(gbnf.o200kTokens)} \`o200k_base\` tokens)`);
  md.push("");

  // Methodology notes
  md.push("## Methodology Notes");
  md.push("");
  md.push(
    `- **Real-World Fixtures:** Datasets 9–${dsCount} are unmodified/sliced open-source JSON payloads bundled in \`fixtures/\` for offline reproducibility (see \`fixtures/THIRD_PARTY_NOTICES.md\` for exact provenance, licenses, and slice modifications). Every dataset is verified for lossless \`parseCore(stringify(v))\` roundtrip during Axis 1.`,
  );
  md.push("- **XML Fairness:** Axis 1 (Token/Byte Efficiency) and Axis 4 (Performance) use minified XML (`format: false`); Axis 3 (Git Diff) uses pretty-printed XML (`format: true`) so XML is evaluated in its strongest form on every axis.");
  md.push("- **Performance Metrics:** Axis 4-1 uses equal JIT warmup (5 iterations) and median latency (`>= 15` samples and `>= 150 ms` per format) on the same 1,500-row logical dataset. `ms/op` measures end-to-end wall-clock speed for the same data; `MB/s` measures raw wire-byte throughput on each format's own payload size (`Payload (KB)`).");
  md.push("- **TTFR (Axis 2):** Both TAUT (`TautStreamParser`) and JSONL are fed through an identical 4 KB chunked loop with 5 warmup runs and median over 50 iterations.");
  md.push("- **Fidelity Matrix (Axis 5):** Every format—including CSV via an RFC-4180 parser—is tested empirically under default serializer settings without external canonicalizers (e.g. RFC 8785 JCS or `js-yaml` `sortKeys: true`).");
  md.push("");

  const output = `${md.join("\n")}\n`;
  writeFileSync(RESULTS_PATH, output, "utf8");
  const uTaut = tokens.totalsUniversal["taut"]!;
  const uJsonMin = tokens.totalsUniversal["json_min"]!;
  const uJsonPretty = tokens.totalsUniversal["json_pretty"]!;
  const uToon = tokens.totalsUniversal["toon"]!;
  const uXml = tokens.totalsUniversal["xml"]!;
  console.log(`\nBenchmark complete! Wrote ${RESULTS_PATH}`);
  console.log(
    `Headline o200k_base (All ${dsCount} datasets): TAUT=${uTaut.o200k} | JSON(min)=${uJsonMin.o200k} (${pctDelta(uTaut.o200k, uJsonMin.o200k)}) | JSON(pretty)=${uJsonPretty.o200k} (${pctDelta(uTaut.o200k, uJsonPretty.o200k)}) | TOON=${uToon.o200k} (${pctDelta(uTaut.o200k, uToon.o200k)}) | XML(min)=${uXml.o200k} (${pctDelta(uTaut.o200k, uXml.o200k)})`,
  );
}

await main();
