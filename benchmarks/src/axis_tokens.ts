import { encode as encodeCl100k } from "gpt-tokenizer/encoding/cl100k_base";
import { encode as encodeO200k } from "gpt-tokenizer/encoding/o200k_base";
import type { BenchmarkDataset } from "./datasets.js";
import { deepEqual, FORMAT_ADAPTERS, UTF8_ENCODER } from "./formats.js";

export interface TokenCell {
  readonly supported: boolean;
  readonly o200k: number;
  readonly cl100k: number;
  readonly bytes: number;
}

export interface TokenDatasetRow {
  readonly dataset: BenchmarkDataset;
  readonly cells: Record<string, TokenCell>;
}

export interface TokenTotals {
  o200k: number;
  cl100k: number;
  bytes: number;
}

export function runAxisTokens(datasets: readonly BenchmarkDataset[]): {
  readonly rows: TokenDatasetRow[];
  readonly totalsUniversal: Record<string, TokenTotals>;
  readonly totalsSynthetic: Record<string, TokenTotals>;
  readonly totalsRealWorld: Record<string, TokenTotals>;
  readonly totalsFlat: Record<string, TokenTotals>;
} {
  const rows: TokenDatasetRow[] = [];
  const totalsUniversal: Record<string, TokenTotals> = {};
  const totalsSynthetic: Record<string, TokenTotals> = {};
  const totalsRealWorld: Record<string, TokenTotals> = {};
  const totalsFlat: Record<string, TokenTotals> = {};

  const universalIds = new Set(
    FORMAT_ADAPTERS.filter((a) => datasets.every((ds) => a.supports(ds))).map((a) => a.id),
  );

  for (const adapter of FORMAT_ADAPTERS) {
    totalsUniversal[adapter.id] = { o200k: 0, cl100k: 0, bytes: 0 };
    totalsSynthetic[adapter.id] = { o200k: 0, cl100k: 0, bytes: 0 };
    totalsRealWorld[adapter.id] = { o200k: 0, cl100k: 0, bytes: 0 };
    totalsFlat[adapter.id] = { o200k: 0, cl100k: 0, bytes: 0 };
  }

  for (const ds of datasets) {
    const cells: Record<string, TokenCell> = {};
    for (const adapter of FORMAT_ADAPTERS) {
      if (!adapter.supports(ds)) {
        cells[adapter.id] = { supported: false, o200k: 0, cl100k: 0, bytes: 0 };
        continue;
      }
      const text = adapter.serialize(ds.data, ds);
      if (adapter.id === "taut") {
        const roundtripped = adapter.parse(text, ds);
        if (!deepEqual(roundtripped, ds.data)) {
          throw new Error(`TAUT lossless roundtrip verification failed on dataset "${ds.id}"`);
        }
      }
      const o200k = encodeO200k(text).length;
      const cl100k = encodeCl100k(text).length;
      const bytes = UTF8_ENCODER.encode(text).length;
      cells[adapter.id] = { supported: true, o200k, cl100k, bytes };

      if (universalIds.has(adapter.id)) {
        const u = totalsUniversal[adapter.id]!;
        u.o200k += o200k;
        u.cl100k += cl100k;
        u.bytes += bytes;

        const bucket = ds.category === "real-world" ? totalsRealWorld[adapter.id]! : totalsSynthetic[adapter.id]!;
        bucket.o200k += o200k;
        bucket.cl100k += cl100k;
        bucket.bytes += bytes;
      }
      if (ds.isFlatTable) {
        const f = totalsFlat[adapter.id]!;
        f.o200k += o200k;
        f.cl100k += cl100k;
        f.bytes += bytes;
      }
    }
    rows.push({ dataset: ds, cells });
  }

  return { rows, totalsUniversal, totalsSynthetic, totalsRealWorld, totalsFlat };
}
