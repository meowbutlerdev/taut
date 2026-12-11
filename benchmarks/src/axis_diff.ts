import { stringify as tautStringify, type JsonValue } from "@taut-format/core";
import { encode as toonEncode } from "@toon-format/toon";
import yaml from "js-yaml";
import * as TOML from "smol-toml";
import { xmlPrettyBuilder } from "./formats.js";

export interface DiffMetric {
  readonly linesChanged: number; // added + deleted lines (matches git diff --numstat)
  readonly charsChanged: number; // sum of lengths of added + deleted lines
}

export interface DiffScenarioResult {
  readonly scenario: string;
  readonly metrics: Record<string, DiffMetric | null>;
}

function splitLinesNormalized(text: string): string[] {
  const normalized = text.endsWith("\n") ? text.slice(0, -1) : text;
  return normalized.split("\n");
}

/**
 * Exact LCS line diff (matches `git diff --numstat` added + deleted line count).
 */
function computeLineDiff(before: string, after: string): DiffMetric {
  const a = splitLinesNormalized(before);
  const b = splitLinesNormalized(after);
  const n = a.length;
  const m = b.length;

  // Trim common prefix & suffix for speed
  let prefix = 0;
  while (prefix < n && prefix < m && a[prefix] === b[prefix]) prefix++;
  let suffix = 0;
  while (
    suffix < n - prefix &&
    suffix < m - prefix &&
    a[n - 1 - suffix] === b[m - 1 - suffix]
  ) {
    suffix++;
  }

  const subA = a.slice(prefix, n - suffix);
  const subB = b.slice(prefix, m - suffix);
  const la = subA.length;
  const lb = subB.length;

  const dp: number[][] = Array.from({ length: la + 1 }, () => new Array<number>(lb + 1).fill(0));
  for (let i = 1; i <= la; i++) {
    for (let j = 1; j <= lb; j++) {
      if (subA[i - 1] === subB[j - 1]) {
        dp[i]![j] = dp[i - 1]![j - 1]! + 1;
      } else {
        dp[i]![j] = Math.max(dp[i - 1]![j]!, dp[i]![j - 1]!);
      }
    }
  }

  // Backtrack to sum character lengths of changed lines
  let i = la;
  let j = lb;
  let linesChanged = 0;
  let charsChanged = 0;
  while (i > 0 || j > 0) {
    if (i > 0 && j > 0 && subA[i - 1] === subB[j - 1]) {
      i--;
      j--;
    } else if (j > 0 && (i === 0 || dp[i]![j - 1]! >= dp[i - 1]![j]!)) {
      linesChanged++;
      charsChanged += subB[j - 1]!.length;
      j--;
    } else {
      linesChanged++;
      charsChanged += subA[i - 1]!.length;
      i--;
    }
  }

  return { linesChanged, charsChanged };
}

function serializeAll(val: JsonValue): Record<string, string | null> {
  let tomlText: string | null = null;
  try {
    tomlText = TOML.stringify(val as Record<string, unknown>);
  } catch {
    tomlText = null;
  }
  return {
    taut: tautStringify(val),
    json_pretty: `${JSON.stringify(val, null, 2)}\n`,
    json_min: JSON.stringify(val),
    yaml: yaml.dump(val, { noRefs: true, lineWidth: -1 }),
    toml: tomlText,
    toon: toonEncode(val),
    xml: xmlPrettyBuilder.build({ root: val }) as string,
  };
}

export function runAxisDiff(): DiffScenarioResult[] {
  const scenarios: Array<{ name: string; before: JsonValue; after: JsonValue }> = [
    {
      name: "1. Append 1 leaf key to nested object",
      before: {
        http: { tls: { enabled: true, min_version: "1.3" } },
      },
      after: {
        http: { tls: { enabled: true, min_version: "1.3", ocsp_stapling: true } },
      },
    },
    {
      name: "2. Edit 1 line inside multiline prompt",
      before: {
        prompt: "Line 1: strict mode\nLine 2: keep minimal diffs\nLine 3: never hallucinate",
      },
      after: {
        prompt: "Line 1: strict mode\nLine 2: keep zero-noise diffs\nLine 3: never hallucinate",
      },
    },
    {
      name: "3. Move nested config block up 1 level (refactor)",
      before: {
        runtime: {
          network: {
            tls: { enabled: true, min_version: "1.3", alpn: ["h2"], strict: true },
          },
        },
      },
      after: {
        runtime: {
          tls: { enabled: true, min_version: "1.3", alpn: ["h2"], strict: true },
        },
      },
    },
    {
      name: "4. Insert new repeated string into value-interned log",
      before: {
        logs: [
          { id: 1, ep: "internal/v1/workspaces/prod/agents/orchestrator/dispatch" },
          { id: 2, ep: "internal/v1/workspaces/prod/agents/orchestrator/dispatch" },
          { id: 3, ep: "internal/v1/workspaces/prod/memory/vector-index/query" },
        ],
      },
      after: {
        logs: [
          { id: 1, ep: "internal/v1/workspaces/prod/agents/orchestrator/dispatch" },
          { id: 2, ep: "internal/v1/workspaces/prod/agents/orchestrator/dispatch" },
          { id: 3, ep: "internal/v1/workspaces/prod/memory/vector-index/query" },
          { id: 4, ep: "internal/v1/workspaces/prod/memory/vector-index/query" },
        ],
      },
    },
    {
      name: "5. Prepend element with sub-table to orders[] array",
      before: {
        orders: [
          { id: "ord_101", items: [{ sku: "A1", qty: 2 }, { sku: "B2", qty: 1 }] },
          { id: "ord_102", items: [{ sku: "C3", qty: 4 }, { sku: "D4", qty: 1 }] },
        ],
      },
      after: {
        orders: [
          { id: "ord_100", items: [{ sku: "Z9", qty: 1 }, { sku: "Y8", qty: 3 }] },
          { id: "ord_101", items: [{ sku: "A1", qty: 2 }, { sku: "B2", qty: 1 }] },
          { id: "ord_102", items: [{ sku: "C3", qty: 4 }, { sku: "D4", qty: 1 }] },
        ],
      },
    },
  ];

  return scenarios.map((sc) => {
    const bMap = serializeAll(sc.before);
    const aMap = serializeAll(sc.after);
    const metrics: Record<string, DiffMetric | null> = {};
    for (const fmt of Object.keys(bMap)) {
      const bText = bMap[fmt]!;
      const aText = aMap[fmt]!;
      metrics[fmt] = bText !== null && aText !== null ? computeLineDiff(bText, aText) : null;
    }
    return { scenario: sc.name, metrics };
  });
}
