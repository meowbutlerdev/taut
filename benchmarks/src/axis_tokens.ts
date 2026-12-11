import { encode as encodeCl100k } from "gpt-tokenizer/encoding/cl100k_base";
import { encode as encodeO200k } from "gpt-tokenizer/encoding/o200k_base";
import type { BenchmarkDataset } from "./datasets.js";
import { deepEqual, FORMAT_ADAPTERS, UTF8_ENCODER } from "./formats.js";

export interface ExtraTokenizer {
  readonly id: string;
  readonly label: string;
  readonly count: (text: string) => number;
}

export interface TokenCell {
  readonly supported: boolean;
  readonly o200k: number;
  readonly cl100k: number;
  readonly bytes: number;
  readonly extra: Record<string, number>;
}

export interface TokenDatasetRow {
  readonly dataset: BenchmarkDataset;
  readonly cells: Record<string, TokenCell>;
}

export interface TokenTotals {
  o200k: number;
  cl100k: number;
  bytes: number;
  extra: Record<string, number>;
}

/**
 * Optionally loads non-OpenAI tokenizers (Llama 3 BPE, Mistral SentencePiece)
 * if installed in `benchmarks/node_modules`, without breaking offline runs.
 */
export async function loadOptionalTokenizers(): Promise<ExtraTokenizer[]> {
  const loaded: ExtraTokenizer[] = [];

  try {
    const pkgName = "llama3-tokenizer-js";
    const mod = (await import(pkgName)) as {
      default?: { encode: (s: string) => number[] };
      encode?: (s: string) => number[];
    };
    const inst = mod.default;
    if (inst && typeof inst.encode === "function") {
      loaded.push({
        id: "llama3",
        label: "`llama3` (Meta Llama 3 128k BPE)",
        count: (text: string) => inst.encode(text).length,
      });
    } else if (typeof mod.encode === "function") {
      const fn = mod.encode;
      loaded.push({
        id: "llama3",
        label: "`llama3` (Meta Llama 3 128k BPE)",
        count: (text: string) => fn(text).length,
      });
    }
  } catch {
    // Optional dependency not installed
  }

  try {
    const pkgName = "mistral-tokenizer-js";
    const mod = (await import(pkgName)) as {
      default?: { encode: (s: string) => number[] };
      encode?: (s: string) => number[];
    };
    const inst = mod.default;
    if (inst && typeof inst.encode === "function") {
      loaded.push({
        id: "mistral_sp",
        label: "`mistral_sp` (SentencePiece BPE)",
        count: (text: string) => inst.encode(text).length,
      });
    } else if (typeof mod.encode === "function") {
      const fn = mod.encode;
      loaded.push({
        id: "mistral_sp",
        label: "`mistral_sp` (SentencePiece BPE)",
        count: (text: string) => fn(text).length,
      });
    }
  } catch {
    // Optional dependency not installed
  }

  return loaded;
}

export function runAxisTokens(
  datasets: readonly BenchmarkDataset[],
  extraTokenizers: readonly ExtraTokenizer[] = [],
): {
  readonly rows: TokenDatasetRow[];
  readonly totalsUniversal: Record<string, TokenTotals>;
  readonly totalsSynthetic: Record<string, TokenTotals>;
  readonly totalsRealWorld: Record<string, TokenTotals>;
  readonly totalsFlat: Record<string, TokenTotals>;
  readonly extraTokenizers: readonly ExtraTokenizer[];
} {
  const rows: TokenDatasetRow[] = [];
  const totalsUniversal: Record<string, TokenTotals> = {};
  const totalsSynthetic: Record<string, TokenTotals> = {};
  const totalsRealWorld: Record<string, TokenTotals> = {};
  const totalsFlat: Record<string, TokenTotals> = {};

  const universalIds = new Set(
    FORMAT_ADAPTERS.filter((a) => datasets.every((ds) => a.supports(ds))).map((a) => a.id),
  );

  const initTotals = (): TokenTotals => ({
    o200k: 0,
    cl100k: 0,
    bytes: 0,
    extra: Object.fromEntries(extraTokenizers.map((t) => [t.id, 0])),
  });

  for (const adapter of FORMAT_ADAPTERS) {
    totalsUniversal[adapter.id] = initTotals();
    totalsSynthetic[adapter.id] = initTotals();
    totalsRealWorld[adapter.id] = initTotals();
    totalsFlat[adapter.id] = initTotals();
  }

  for (const ds of datasets) {
    const cells: Record<string, TokenCell> = {};
    for (const adapter of FORMAT_ADAPTERS) {
      if (!adapter.supports(ds)) {
        cells[adapter.id] = { supported: false, o200k: 0, cl100k: 0, bytes: 0, extra: {} };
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
      const extra: Record<string, number> = {};
      for (const et of extraTokenizers) {
        extra[et.id] = et.count(text);
      }
      cells[adapter.id] = { supported: true, o200k, cl100k, bytes, extra };

      if (universalIds.has(adapter.id)) {
        const u = totalsUniversal[adapter.id]!;
        u.o200k += o200k;
        u.cl100k += cl100k;
        u.bytes += bytes;
        for (const et of extraTokenizers) {
          u.extra[et.id] = (u.extra[et.id] ?? 0) + extra[et.id]!;
        }

        const bucket = ds.category === "real-world" ? totalsRealWorld[adapter.id]! : totalsSynthetic[adapter.id]!;
        bucket.o200k += o200k;
        bucket.cl100k += cl100k;
        bucket.bytes += bytes;
        for (const et of extraTokenizers) {
          bucket.extra[et.id] = (bucket.extra[et.id] ?? 0) + extra[et.id]!;
        }
      }
      if (ds.isFlatTable) {
        const f = totalsFlat[adapter.id]!;
        f.o200k += o200k;
        f.cl100k += cl100k;
        f.bytes += bytes;
        for (const et of extraTokenizers) {
          f.extra[et.id] = (f.extra[et.id] ?? 0) + extra[et.id]!;
        }
      }
    }
    rows.push({ dataset: ds, cells });
  }

  return { rows, totalsUniversal, totalsSynthetic, totalsRealWorld, totalsFlat, extraTokenizers };
}
