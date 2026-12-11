import { performance } from "node:perf_hooks";
import { parseCore, stringify as tautStringify, TautStreamParser, type JsonObject } from "@taut-format/core";
import { decode as toonDecode, encode as toonEncode } from "@toon-format/toon";
import yaml from "js-yaml";
import * as TOML from "smol-toml";
import { UTF8_ENCODER, xmlMinBuilder, xmlParser } from "./formats.js";

export interface PerfFormatRow {
  readonly label: string;
  readonly runtime: "V8 C++ Native" | "Pure JS/TS";
  readonly payloadKb: number;
  readonly parseMs: number;
  readonly parseMbPerSec: number;
  readonly stringifyMs: number;
  readonly stringifyMbPerSec: number;
}

export interface LinearityPoint {
  readonly label: string;
  readonly rows: number;
  readonly payloadBytes: number;
  readonly parseMs: number;
  readonly mbPerSec: number;
}

export interface PerfSuiteResult {
  readonly throughput: PerfFormatRow[];
  readonly internedThroughput: PerfFormatRow;
  readonly linearity: LinearityPoint[];
  readonly stream10MbPeakHeapMb: number;
  readonly stream10MbRecords: number;
  readonly gcExposed: boolean;
}

/** Module-level sink to prevent V8 dead-code elimination of benchmarked calls. */
let benchmarkSink: unknown;

function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0 ? (sorted[mid - 1]! + sorted[mid]!) / 2 : sorted[mid]!;
}

function measureMedianMs(
  fn: () => unknown,
  warmup: number,
  minIters: number,
  minTimeMs: number,
): number {
  for (let i = 0; i < warmup; i++) {
    benchmarkSink = fn();
  }
  const samples: number[] = [];
  const wallStart = performance.now();
  while (samples.length < minIters || performance.now() - wallStart < minTimeMs) {
    const t0 = performance.now();
    benchmarkSink = fn();
    samples.push(performance.now() - t0);
    if (samples.length >= 200) break;
  }
  if (benchmarkSink === undefined) {
    throw new Error("Benchmark function unexpectedly returned undefined");
  }
  return median(samples);
}

function makeRows(n: number): { users: JsonObject[] } {
  const rows: JsonObject[] = [];
  for (let i = 1; i <= n; i++) {
    rows.push({
      id: i,
      name: `user_${i}`,
      role: i % 2 === 0 ? "admin" : "editor",
      region: i % 3 === 0 ? "ap-northeast-2" : "us-west-2",
      active: i % 5 !== 0,
      score: (i * 13) % 100,
    });
  }
  return { users: rows };
}

function makeInternedRows(n: number): { logs: JsonObject[] } {
  const endpoints = [
    "internal/v1/workspaces/production/agents/orchestrator/dispatch",
    "internal/v1/workspaces/production/memory/vector-index/query",
    "internal/v1/workspaces/production/telemetry/trace-collector/ingest",
  ];
  const clusters = [
    "urn:cluster:ap-northeast-2:prod-inference-pool-alpha",
    "urn:cluster:us-west-2:prod-inference-pool-beta",
  ];
  const rows: JsonObject[] = [];
  for (let i = 1; i <= n; i++) {
    rows.push({
      seq: i,
      endpoint: endpoints[i % endpoints.length]!,
      cluster: clusters[i % clusters.length]!,
      latency_ms: 10 + ((i * 19) % 200),
      ok: i % 7 !== 0,
    });
  }
  return { logs: rows };
}

export function runAxisPerf(): PerfSuiteResult {
  // 1. Throughput comparison on identical 1,500-row logical dataset (equal warmup + median sampling)
  const payload1500 = makeRows(1500);

  const candidates: Array<{
    label: string;
    runtime: "V8 C++ Native" | "Pure JS/TS";
    serialize: () => string;
    parse: (s: string) => unknown;
  }> = [
    {
      label: "JSON (V8 Native)",
      runtime: "V8 C++ Native",
      serialize: () => JSON.stringify(payload1500),
      parse: (s) => JSON.parse(s) as unknown,
    },
    {
      label: "TAUT v1.0",
      runtime: "Pure JS/TS",
      serialize: () => tautStringify(payload1500),
      parse: (s) => parseCore(s),
    },
    {
      label: "TOON",
      runtime: "Pure JS/TS",
      serialize: () => toonEncode(payload1500),
      parse: (s) => toonDecode(s),
    },
    {
      label: "TOML (smol-toml)",
      runtime: "Pure JS/TS",
      serialize: () => TOML.stringify(payload1500 as Record<string, unknown>),
      parse: (s) => TOML.parse(s),
    },
    {
      label: "XML (fast-xml-parser)",
      runtime: "Pure JS/TS",
      serialize: () => xmlMinBuilder.build({ root: payload1500 }) as string,
      parse: (s) => xmlParser.parse(s) as unknown,
    },
    {
      label: "YAML (js-yaml)",
      runtime: "Pure JS/TS",
      serialize: () => yaml.dump(payload1500, { noRefs: true }),
      parse: (s) => yaml.load(s),
    },
  ];

  const throughput: PerfFormatRow[] = candidates.map((c) => {
    const text = c.serialize();
    const bytes = UTF8_ENCODER.encode(text).length;
    const kb = bytes / 1024;
    const mb = bytes / (1024 * 1024);
    const parseMs = measureMedianMs(() => c.parse(text), 5, 15, 150);
    const stringifyMs = measureMedianMs(() => c.serialize(), 5, 15, 150);
    return {
      label: c.label,
      runtime: c.runtime,
      payloadKb: Number(kb.toFixed(1)),
      parseMs: Number(parseMs.toFixed(2)),
      parseMbPerSec: Number((mb / (parseMs / 1000)).toFixed(1)),
      stringifyMs: Number(stringifyMs.toFixed(2)),
      stringifyMbPerSec: Number((mb / (stringifyMs / 1000)).toFixed(1)),
    };
  });

  // 1b. TAUT v1.0 throughput with heavy $hash value interning (1,500 repeated-string log rows)
  const internedPayload = makeInternedRows(1500);
  const internedText = tautStringify(internedPayload);
  const internedBytes = UTF8_ENCODER.encode(internedText).length;
  const internedMb = internedBytes / (1024 * 1024);
  const internedParseMs = measureMedianMs(() => parseCore(internedText), 5, 15, 150);
  const internedStringifyMs = measureMedianMs(() => tautStringify(internedPayload), 5, 15, 150);
  const internedThroughput: PerfFormatRow = {
    label: "TAUT v1.0 ($hash interning active, 1,500 rows)",
    runtime: "Pure JS/TS",
    payloadKb: Number((internedBytes / 1024).toFixed(1)),
    parseMs: Number(internedParseMs.toFixed(2)),
    parseMbPerSec: Number((internedMb / (internedParseMs / 1000)).toFixed(1)),
    stringifyMs: Number(internedStringifyMs.toFixed(2)),
    stringifyMbPerSec: Number((internedMb / (internedStringifyMs / 1000)).toFixed(1)),
  };

  // 2. O(N) Linearity: ~1 KB (20 rows) -> ~100 KB (2,000 rows) -> ~10 MB (200,000 rows)
  const scaleConfigs = [
    { label: "~1 KB", rows: 20, warmup: 5, minIters: 50, minTimeMs: 100 },
    { label: "~100 KB", rows: 2_000, warmup: 5, minIters: 20, minTimeMs: 150 },
    { label: "~10 MB", rows: 200_000, warmup: 1, minIters: 3, minTimeMs: 0 },
  ];

  const linearity: LinearityPoint[] = [];
  let taut10MbText = "";

  for (const cfg of scaleConfigs) {
    const text = tautStringify(makeRows(cfg.rows));
    const bytes = UTF8_ENCODER.encode(text).length;
    if (cfg.rows === 200_000) {
      taut10MbText = text;
    }
    const ms = measureMedianMs(() => parseCore(text), cfg.warmup, cfg.minIters, cfg.minTimeMs);
    const mb = bytes / (1024 * 1024);
    linearity.push({
      label: cfg.label,
      rows: cfg.rows,
      payloadBytes: bytes,
      parseMs: Number(ms.toFixed(2)),
      mbPerSec: Number((mb / (ms / 1000)).toFixed(1)),
    });
  }

  // 3. Bounded-memory incremental streaming over ~10 MB payload
  const maybeGc = (globalThis as { gc?: () => void }).gc;
  const gcExposed = typeof maybeGc === "function";
  if (gcExposed) maybeGc();

  const heapBefore = process.memoryUsage().heapUsed;
  let peakHeap = heapBefore;
  let recordCount = 0;
  const stream = new TautStreamParser({
    retainBuffer: false,
    onRecord: () => {
      recordCount++;
      if (recordCount % 10_000 === 0) {
        const cur = process.memoryUsage().heapUsed;
        if (cur > peakHeap) peakHeap = cur;
      }
    },
  });
  const chunkSize = 65_536;
  for (let i = 0; i < taut10MbText.length; i += chunkSize) {
    stream.push(taut10MbText.slice(i, i + chunkSize));
  }
  stream.finish();
  const heapAfter = process.memoryUsage().heapUsed;
  if (heapAfter > peakHeap) peakHeap = heapAfter;

  const stream10MbPeakHeapMb = Number(((peakHeap - heapBefore) / (1024 * 1024)).toFixed(2));

  return {
    throughput,
    internedThroughput,
    linearity,
    stream10MbPeakHeapMb: Math.max(0, stream10MbPeakHeapMb),
    stream10MbRecords: recordCount,
    gcExposed,
  };
}
