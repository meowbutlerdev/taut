import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { parseCore, stringify as tautStringify, type JsonObject, type JsonValue } from "@taut-format/core";
import { decode as toonDecode, encode as toonEncode } from "@toon-format/toon";
import { encode as encodeO200k } from "gpt-tokenizer/encoding/o200k_base";
import yaml from "js-yaml";
import * as TOML from "smol-toml";
import {
  deepEqual,
  parseDelimited,
  serializeDelimited,
  UTF8_ENCODER,
  xmlMinBuilder,
  xmlParser,
} from "./formats.js";

const __dirname = dirname(fileURLToPath(import.meta.url));
const GBNF_PATH = join(__dirname, "../../spec/taut.gbnf");

export interface FidelityRow {
  readonly check: string;
  readonly results: Record<string, boolean>;
}

export interface GbnfMetrics {
  readonly bytes: number;
  readonly lines: number;
  readonly rules: number;
  readonly o200kTokens: number;
}

function csvRoundtrip(v: JsonValue): unknown {
  if (typeof v !== "object" || v === null || Array.isArray(v)) {
    throw new Error("CSV requires object or flat table input");
  }
  const obj = v as JsonObject;
  const keys = Object.keys(obj);
  // Single wrapper key holding an array of row objects (e.g. { rows: [...] })
  if (keys.length === 1) {
    const k = keys[0]!;
    const inner = obj[k];
    if (Array.isArray(inner) && inner.every((r) => typeof r === "object" && r !== null && !Array.isArray(r))) {
      const csv = serializeDelimited(inner as JsonObject[], ",");
      return { [k]: parseDelimited(csv, ",") };
    }
  }
  // Single flat record encoded as 1-row CSV
  const csv = serializeDelimited([obj], ",");
  const parsed = parseDelimited(csv, ",");
  return parsed[0];
}

function testRoundtrip(
  fn: (v: JsonValue) => unknown,
  input: JsonValue,
  expected: JsonValue = input,
): boolean {
  try {
    const out = fn(input);
    return deepEqual(out, expected);
  } catch {
    return false;
  }
}

export function runAxisFidelity(): {
  readonly matrix: FidelityRow[];
  readonly gbnf: GbnfMetrics;
} {
  const runners: Record<string, (v: JsonValue) => unknown> = {
    taut: (v) => parseCore(tautStringify(v)),
    json: (v) => JSON.parse(JSON.stringify(v)) as unknown,
    yaml: (v) => yaml.load(yaml.dump(v, { noRefs: true })),
    toml: (v) => TOML.parse(TOML.stringify(v as Record<string, unknown>)),
    toon: (v) => toonDecode(toonEncode(v)),
    xml: (v) => {
      const parsed = xmlParser.parse(xmlMinBuilder.build({ root: v }) as string) as Record<string, unknown>;
      return parsed["root"];
    },
    csv: (v) => csvRoundtrip(v),
  };

  const checks: Array<{ name: string; input: JsonValue; expected?: JsonValue }> = [
    {
      name: "null vs absent key (~)",
      input: { rows: [{ id: 1, bio: null }, { id: 2 }] },
    },
    {
      name: "Norway problem (\"NO\", \"on\")",
      input: { country: "NO", flag: "on" },
    },
    {
      name: "Reserved word strings (\"true\", \"null\")",
      input: { a: "true", b: "false", c: "null" },
    },
    {
      name: "Numeric-looking string (\"0123\")",
      input: { pin: "0123", ver: "1.30" },
    },
    {
      name: "-0 normalization to 0",
      input: { zero: -0 },
      expected: { zero: 0 },
    },
    {
      name: "Unicode & surrogate-pair emoji",
      input: { text: "안녕하세요 🚀", 키: "값" },
    },
    {
      name: "Deep nesting (6 levels)",
      input: { a: { b: { c: { d: { e: { f: 1 } } } } } },
    },
  ];

  const matrix: FidelityRow[] = checks.map((c) => {
    const results: Record<string, boolean> = {};
    for (const [id, fn] of Object.entries(runners)) {
      results[id] = testRoundtrip(fn, c.input, c.expected ?? c.input);
    }
    return { check: c.name, results };
  });

  // __proto__ own-property safety check (isolated cleanup so one format cannot poison others)
  const protoInput: Record<string, JsonValue> = {};
  Object.defineProperty(protoInput, "__proto__", {
    value: { safe: true },
    enumerable: true,
    writable: true,
    configurable: true,
  });
  const protoResults: Record<string, boolean> = {};
  for (const [id, fn] of Object.entries(runners)) {
    try {
      const out = fn(protoInput) as Record<string, unknown>;
      protoResults[id] =
        typeof out === "object" &&
        out !== null &&
        Object.prototype.hasOwnProperty.call(out, "__proto__") &&
        (Object.prototype as Record<string, unknown>)["safe"] === undefined;
    } catch {
      protoResults[id] = false;
    } finally {
      delete (Object.prototype as Record<string, unknown>)["safe"];
    }
  }
  matrix.push({ check: "__proto__ own-property safety", results: protoResults });

  // Canonical key-order determinism check: semantically identical inputs with reversed key order
  // must serialize to identical bytes under default serializer settings and roundtrip losslessly.
  const sampleA: JsonValue = { z: 1, a: [{ y: 2, x: "hi" }, { x: "yo" }] };
  const sampleB: JsonValue = { a: [{ x: "hi", y: 2 }, { x: "yo" }], z: 1 };

  const checkCanonical = (ser: (v: JsonValue) => string, par: (s: string) => unknown): boolean => {
    try {
      const sA = ser(sampleA);
      const sB = ser(sampleB);
      const parsed = par(sA);
      return deepEqual(parsed, sampleA) && sA === sB && ser(parsed as JsonValue) === sA;
    } catch {
      return false;
    }
  };
  const canonicalResults: Record<string, boolean> = {
    taut: checkCanonical((v) => tautStringify(v), (s) => parseCore(s)),
    json: checkCanonical((v) => JSON.stringify(v), (s) => JSON.parse(s) as unknown),
    yaml: checkCanonical((v) => yaml.dump(v, { noRefs: true }), (s) => yaml.load(s)),
    toml: checkCanonical((v) => TOML.stringify(v as Record<string, unknown>), (s) => TOML.parse(s)),
    toon: checkCanonical((v) => toonEncode(v), (s) => toonDecode(s)),
    xml: checkCanonical(
      (v) => xmlMinBuilder.build({ root: v }) as string,
      (s) => (xmlParser.parse(s) as Record<string, unknown>)["root"],
    ),
    csv: checkCanonical(
      (v) => serializeDelimited([v as JsonObject], ","),
      (s) => parseDelimited(s, ",")[0],
    ),
  };
  matrix.push({ check: "Canonical determinism (key-order)", results: canonicalResults });

  // Axis 6-A: Static GBNF grammar metrics
  const gbnfText = readFileSync(GBNF_PATH, "utf8");
  const lines = gbnfText.split("\n");
  const rules = lines.filter((l) => l.includes("::=")).length;
  const gbnf: GbnfMetrics = {
    bytes: UTF8_ENCODER.encode(gbnfText).length,
    lines: lines.length,
    rules,
    o200kTokens: encodeO200k(gbnfText).length,
  };

  return { matrix, gbnf };
}
