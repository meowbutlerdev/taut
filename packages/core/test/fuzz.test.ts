import { describe, expect, it } from "vitest";
import { parseCore, stringify, type JsonArray, type JsonObject, type JsonValue } from "../src/index.js";

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const TRICKY_STRINGS = [
  "",
  "true",
  "false",
  "null",
  "~",
  "NO",
  "yes",
  "007",
  "1.3",
  "-42",
  ".env",
  "$a9f2",
  "&ref:1",
  "@admin",
  "|pipe",
  "hello world",
  "line1\nline2",
  "line1\nline2\n",
  "win\r\nline",
  "quote\"and\\slash",
  "안녕하세요 🐱",
  "org/shared/platform/infrastructure/production/cluster-01",
  "engineering/platform/shared-department-path",
];

const TRICKY_KEYS = [
  "a",
  "id",
  "name",
  "api.v2",
  "rate limit",
  "@meta",
  "~temp",
  "true",
  "007",
  "__proto__",
  "키",
];

function randomJson(rand: () => number, depth: number): JsonValue {
  const maxChoice = depth <= 0 ? 4 : 7;
  const choice = Math.floor(rand() * maxChoice);

  switch (choice) {
    case 0:
      return null;
    case 1:
      return rand() < 0.5;
    case 2: {
      const r = rand();
      if (r < 0.25) return 0;
      if (r < 0.5) return Math.floor((rand() - 0.5) * 10000);
      return Number(((rand() - 0.5) * 1000).toFixed(4));
    }
    case 3:
      return TRICKY_STRINGS[Math.floor(rand() * TRICKY_STRINGS.length)]!;
    case 4: {
      const len = Math.floor(rand() * 5);
      const arr: JsonArray = [];
      for (let i = 0; i < len; i++) {
        const row: JsonObject = {};
        Object.defineProperty(row, "id", {
          value: i,
          enumerable: true,
          writable: true,
          configurable: true,
        });
        if (rand() < 0.8) {
          Object.defineProperty(row, "val", {
            value: randomJson(rand, depth - 1),
            enumerable: true,
            writable: true,
            configurable: true,
          });
        }
        arr.push(row);
      }
      return arr;
    }
    case 5: {
      const len = Math.floor(rand() * 5);
      const arr: JsonArray = [];
      for (let i = 0; i < len; i++) {
        arr.push(randomJson(rand, depth - 1));
      }
      return arr;
    }
    default: {
      const len = Math.floor(rand() * 5);
      const obj: JsonObject = {};
      for (let i = 0; i < len; i++) {
        const key = TRICKY_KEYS[Math.floor(rand() * TRICKY_KEYS.length)]!;
        Object.defineProperty(obj, key, {
          value: randomJson(rand, depth - 1),
          enumerable: true,
          writable: true,
          configurable: true,
        });
      }
      return obj;
    }
  }
}

describe("TAUT v1.0 Roundtrip & Idempotency Fuzzing", () => {
  it("losslessly roundtrips 3,000 random nested JSON structures with canonical idempotency", () => {
    const rand = mulberry32(20261210);
    for (let i = 0; i < 3000; i++) {
      const original = randomJson(rand, 3);
      const taut = stringify(original);
      const parsed = parseCore(taut);
      expect(parsed).toStrictEqual(original);
      expect(stringify(parsed)).toBe(taut);
    }
  });

  it("rejects NaN and Infinity in stringify()", () => {
    expect(() => stringify(Number.NaN)).toThrow(TypeError);
    expect(() => stringify(Number.POSITIVE_INFINITY)).toThrow(TypeError);
    expect(() => stringify({ a: Number.NEGATIVE_INFINITY })).toThrow(TypeError);
  });
});
