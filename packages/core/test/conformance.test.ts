import { readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import {
  applyPatch,
  fnv1a64Base36,
  format,
  parse,
  parseCore,
  recover,
  stringify,
  type JsonValue,
  type TautValue,
} from "../src/index.js";

const __dirname = dirname(fileURLToPath(import.meta.url));
const CONFORMANCE_DIR = join(__dirname, "../../../spec/conformance");

interface ValidCase {
  id: string;
  description: string;
  input: string;
  expected: JsonValue;
  checkOwnProperty?: string[];
}

interface InvalidCase {
  id: string;
  description: string;
  input: string;
  errorCode: string;
}

interface RoundtripCase {
  id: string;
  description: string;
  json: JsonValue;
  canonical?: string;
  nonCanonicalInput?: string;
  expectInterning?: boolean;
  internedStrings?: string[];
}

interface TruncationCase {
  id: string;
  description: string;
  input: string;
  expected: {
    value: TautValue | null;
    truncated: boolean;
    activeSection: string | null;
    expectError: boolean;
  };
}

interface Layer2Case {
  id: string;
  kind: "envelope" | "patch" | "blob";
  description: string;
  input?: string;
  base?: TautValue;
  patch?: string;
  expected?: TautValue;
  expectedMeta?: Record<string, unknown>;
  expectedData?: TautValue;
  expectedTruncated?: boolean;
}

function loadFixtures<T>(subdir: string): Array<{ file: string; cases: T[] }> {
  const dir = join(CONFORMANCE_DIR, subdir);
  const files = readdirSync(dir)
    .filter((f) => f.endsWith(".json"))
    .sort();
  return files.map((file) => {
    const raw = JSON.parse(readFileSync(join(dir, file), "utf8")) as { cases: T[] };
    return { file, cases: raw.cases };
  });
}

describe("TAUT v1.0 Conformance Suite", () => {
  describe("valid/", () => {
    for (const { file, cases } of loadFixtures<ValidCase>("valid")) {
      describe(file, () => {
        for (const tc of cases) {
          it(`${tc.id}: ${tc.description}`, () => {
            const actual = parseCore(tc.input);
            expect(actual).toStrictEqual(tc.expected);
            if (tc.checkOwnProperty !== undefined && typeof actual === "object" && actual !== null) {
              for (const prop of tc.checkOwnProperty) {
                expect(Object.prototype.hasOwnProperty.call(actual, prop)).toBe(true);
              }
            }
          });
        }
      });
    }
  });

  describe("invalid/", () => {
    for (const { file, cases } of loadFixtures<InvalidCase>("invalid")) {
      describe(file, () => {
        for (const tc of cases) {
          it(`${tc.id}: ${tc.description}`, () => {
            expect(() => parseCore(tc.input)).toThrow();
          });
        }
      });
    }
  });

  describe("roundtrip/", () => {
    for (const { file, cases } of loadFixtures<RoundtripCase>("roundtrip")) {
      describe(file, () => {
        for (const tc of cases) {
          it(`${tc.id}: ${tc.description}`, () => {
            const serialized = stringify(tc.json);
            if (tc.canonical !== undefined) {
              expect(serialized).toBe(tc.canonical);
            }
            if (tc.expectInterning === true && tc.internedStrings !== undefined) {
              for (const str of tc.internedStrings) {
                const expectedHash = fnv1a64Base36(str).slice(1, 5);
                expect(serialized).toContain(`$${expectedHash} ${JSON.stringify(str)}\n`);
              }
            }
            const reparsed = parseCore(serialized);
            expect(reparsed).toStrictEqual(tc.json);
            expect(stringify(reparsed)).toBe(serialized);
            if (tc.nonCanonicalInput !== undefined && tc.canonical !== undefined) {
              expect(format(tc.nonCanonicalInput)).toBe(tc.canonical);
            }
          });
        }
      });
    }
  });

  describe("truncation/", () => {
    for (const { file, cases } of loadFixtures<TruncationCase>("truncation")) {
      describe(file, () => {
        for (const tc of cases) {
          it(`${tc.id}: ${tc.description}`, () => {
            const res = recover(tc.input);
            if (tc.expected.expectError) {
              expect(res.error).not.toBeNull();
              expect(res.truncated).toBe(false);
            } else {
              expect(res.error).toBeNull();
              expect(res.truncated).toBe(tc.expected.truncated);
              expect(res.activeSection).toBe(tc.expected.activeSection);
              expect(res.value).toStrictEqual(tc.expected.value);
            }
          });
        }
      });
    }
  });

  describe("layer2/", () => {
    for (const { file, cases } of loadFixtures<Layer2Case>("layer2")) {
      describe(file, () => {
        for (const tc of cases) {
          it(`${tc.id}: ${tc.description}`, () => {
            if (tc.kind === "envelope") {
              const res = parse(tc.input!);
              expect(res.truncated).toBe(tc.expectedTruncated);
              expect(res.meta).toStrictEqual(tc.expectedMeta);
              expect(res.data).toStrictEqual(tc.expectedData);
            } else if (tc.kind === "patch") {
              const patched = applyPatch(tc.base!, tc.patch!);
              expect(patched).toStrictEqual(tc.expected);
            } else if (tc.kind === "blob") {
              const res = parse(tc.input!);
              expect(res.data).toStrictEqual(tc.expectedData);
              expect(() => parseCore(tc.input!)).toThrow();
            }
          });
        }
      });
    }
  });
});
