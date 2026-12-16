import { stringify } from "@taut-format/core";
import { describe, expect, it } from "vitest";
import {
  computeFormatComparison,
  estimateTokens,
  serializeToon,
  serializeYaml,
  utf8Bytes,
} from "../src/compare.js";

describe("playground compare utilities", () => {
  it("counts UTF-8 byte lengths accurately for ASCII, Korean, and emoji", () => {
    expect(utf8Bytes("")).toBe(0);
    expect(utf8Bytes("taut")).toBe(4);
    expect(utf8Bytes("한글")).toBe(6);
    expect(utf8Bytes("🚀")).toBe(4);
  });

  it("serializes YAML with quoting for reserved words, numbers, and multiline strings", () => {
    const yaml = serializeYaml({
      flag: "true",
      version: "1.0",
      empty: "",
      note: "line1\nline2",
      items: [],
      meta: {},
    });

    expect(yaml).toContain('flag: "true"');
    expect(yaml).toContain('version: "1.0"');
    expect(yaml).toContain('empty: ""');
    expect(yaml).toContain("note: |-\n  line1\n  line2");
    expect(yaml).toContain("items: []");
    expect(yaml).toContain("meta: {}");
  });

  it("serializes TOON tabular arrays for uniform primitive object arrays", () => {
    const toon = serializeToon({
      users: [
        { id: 1, name: "Alice", active: true },
        { id: 2, name: "Bob", active: false },
      ],
    });

    expect(toon).toBe("users[2]{id,name,active}:\n  1,Alice,true\n  2,Bob,false");
  });

  it("serializes TOON nested/heterogeneous arrays and quoted primitives", () => {
    const toon = serializeToon({
      tags: ["a", "true", "123", "x,y"],
      mixed: [{ k: "v" }, [1, 2], null],
    });

    expect(toon).toContain('tags[4]: a,"true","123","x,y"');
    expect(toon).toContain("mixed[3]:\n  - k: v\n  - [2]: 1,2\n  - null");
  });

  it("estimates non-zero o200k-calibrated tokens monotonically", () => {
    expect(estimateTokens("")).toBe(0);
    const shortCount = estimateTokens("hello");
    const longCount = estimateTokens("hello world from TAUT structured serialization format");
    expect(shortCount).toBeGreaterThan(0);
    expect(longCount).toBeGreaterThan(shortCount);
    expect(estimateTokens("한국어 테스트 🚀")).toBeGreaterThan(0);
  });

  it("computes format comparison metrics with TAUT as primary and JSON (min) as baseline", () => {
    const sample = {
      users: [
        { id: 1, name: "Alice", role: "admin", active: true },
        { id: 2, name: "Bob", role: "editor", active: true },
        { id: 3, name: "Carol", role: "viewer", active: false },
      ],
    };
    const tautText = stringify(sample);
    const metrics = computeFormatComparison(sample, tautText);

    expect(metrics.map((m) => m.id)).toEqual(["taut", "json_min", "toon", "yaml"]);

    const taut = metrics[0]!;
    const jsonMin = metrics[1]!;

    expect(taut.label).toBe("TAUT");
    expect(taut.isPrimary).toBe(true);
    expect(jsonMin.isPrimary).toBe(false);
    expect(jsonMin.byteDeltaVsJsonPct).toBe(0);
    expect(jsonMin.tokenDeltaVsJsonPct).toBe(0);
    expect(taut.bytes).toBeLessThan(jsonMin.bytes);
    expect(taut.tokens).toBeLessThan(jsonMin.tokens);
    expect(taut.tokenDeltaVsJsonPct).toBeLessThan(0);
  });
});
