import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  computeStats,
  estimateTokens,
  MissingTokenizerPackageError,
  parseJsonl,
  resolveTokenizer,
  runCli,
  UnknownTokenizerError,
  type CliIO,
  type TokenizerAdapter,
} from "../src/index.js";

interface MockIoResult {
  readonly io: CliIO;
  readonly files: Map<string, string>;
  readonly getStdout: () => string;
  readonly getStderr: () => string;
}

function createMockIo(
  stdin = "",
  initialFiles: Record<string, string> = {},
  customResolveTokenizer?: (name: string) => Promise<TokenizerAdapter>,
): MockIoResult {
  const files = new Map<string, string>(Object.entries(initialFiles));
  let stdout = "";
  let stderr = "";

  const io: CliIO = {
    async readStdin() {
      return stdin;
    },
    async readFile(path: string) {
      const content = files.get(path);
      if (content === undefined) {
        throw new Error(`ENOENT: no such file or directory, open '${path}'`);
      }
      return content;
    },
    async writeFile(path: string, content: string) {
      files.set(path, content);
    },
    writeStdout(text: string) {
      stdout += text;
    },
    writeStderr(text: string) {
      stderr += text;
    },
    ...(customResolveTokenizer ? { resolveTokenizer: customResolveTokenizer } : {}),
  };

  return {
    io,
    files,
    getStdout: () => stdout,
    getStderr: () => stderr,
  };
}

describe("@taut-format/cli", () => {
  describe("global flags & argument validation", () => {
    it("prints root help with no arguments or --help", async () => {
      const m1 = createMockIo();
      expect(await runCli([], m1.io)).toBe(0);
      expect(m1.getStdout()).toContain("Usage:");
      expect(m1.getStdout()).toContain("encode");

      const m2 = createMockIo();
      expect(await runCli(["--help"], m2.io)).toBe(0);
      expect(m2.getStdout()).toContain("stats");
    });

    it("prints version with -v / --version", async () => {
      const m = createMockIo();
      expect(await runCli(["--version"], m.io)).toBe(0);
      expect(m.getStdout()).toMatch(/^taut \d+\.\d+\.\d+ \(Spec v1\.1\)\n$/);
    });

    it("prints subcommand help", async () => {
      const m = createMockIo();
      expect(await runCli(["encode", "--help"], m.io)).toBe(0);
      expect(m.getStdout()).toContain("Usage: taut encode");
      expect(m.getStdout()).toContain("--no-intern");
    });

    it("returns exit code 2 for unknown command or unknown option", async () => {
      const m1 = createMockIo();
      expect(await runCli(["nope"], m1.io)).toBe(2);
      expect(m1.getStderr()).toContain('Unknown command "nope"');

      const m2 = createMockIo();
      expect(await runCli(["encode", "--bogus"], m2.io)).toBe(2);
      expect(m2.getStderr()).toContain("Error:");
    });
  });

  describe("encode & decode", () => {
    const sampleData = {
      users: [
        { id: 1, name: "Alice", dept: "engineering/platform/infrastructure" },
        { id: 2, name: "Bob", dept: "engineering/platform/infrastructure" },
        { id: 3, name: "Carol", dept: "engineering/platform/infrastructure" },
      ],
    };

    it("round-trips JSON -> TAUT -> JSON losslessly via stdin/stdout", async () => {
      const enc = createMockIo(JSON.stringify(sampleData));
      expect(await runCli(["encode"], enc.io)).toBe(0);
      const tautOut = enc.getStdout();
      expect(tautOut).toContain("@users[");
      expect(tautOut.trimEnd().endsWith("@.")).toBe(true);

      const dec = createMockIo(tautOut);
      expect(await runCli(["decode"], dec.io)).toBe(0);
      expect(JSON.parse(dec.getStdout())).toEqual(sampleData);
    });

    it("respects --no-intern when encoding repeated long strings", async () => {
      const withIntern = createMockIo(JSON.stringify(sampleData));
      expect(await runCli(["encode"], withIntern.io)).toBe(0);
      expect(withIntern.getStdout()).toMatch(/^\$[a-z0-9]{4} /m);

      const noIntern = createMockIo(JSON.stringify(sampleData));
      expect(await runCli(["encode", "--no-intern"], noIntern.io)).toBe(0);
      expect(noIntern.getStdout()).not.toMatch(/^\$[a-z0-9]{4} /m);
    });

    it("supports -o/--output and --pretty", async () => {
      const m1 = createMockIo("", { "in.json": JSON.stringify({ b: 2, a: 1 }) });
      expect(await runCli(["encode", "in.json", "-o", "out.taut"], m1.io)).toBe(0);
      expect(m1.getStdout()).toBe("");
      const taut = m1.files.get("out.taut");
      expect(taut).toBeDefined();

      const m2 = createMockIo("", { "out.taut": taut! });
      expect(await runCli(["decode", "out.taut", "--pretty"], m2.io)).toBe(0);
      expect(m2.getStdout()).toBe('{\n  "a": 1,\n  "b": 2\n}\n');
    });

    it("returns exit code 1 on invalid JSON or invalid TAUT", async () => {
      const badJson = createMockIo("{not valid json");
      expect(await runCli(["encode"], badJson.io)).toBe(1);
      expect(badJson.getStderr()).toContain("Error:");

      const badTaut = createMockIo("@users[id name]\n1 Alice\n");
      expect(await runCli(["decode"], badTaut.io)).toBe(1);
      expect(badTaut.getStderr()).toContain("Error:");
    });
  });

  describe("format", () => {
    const unformatted = "@config\nz 2\na 1\n@.\n";
    const canonical = "@config\na 1\nz 2\n@.\n";

    it("formats TAUT into canonical form", async () => {
      const m = createMockIo(unformatted);
      expect(await runCli(["format"], m.io)).toBe(0);
      expect(m.getStdout()).toBe(canonical);
    });

    it("supports --check returning 0 for canonical and 1 for non-canonical", async () => {
      const ok = createMockIo(canonical);
      expect(await runCli(["format", "--check"], ok.io)).toBe(0);
      expect(ok.getStderr()).toBe("");

      const fail = createMockIo(unformatted);
      expect(await runCli(["format", "--check"], fail.io)).toBe(1);
      expect(fail.getStderr()).toContain("Not in canonical TAUT format");
    });

    it("supports --write in place and rejects invalid flag combinations", async () => {
      const m = createMockIo("", { "cfg.taut": unformatted });
      expect(await runCli(["format", "cfg.taut", "--write"], m.io)).toBe(0);
      expect(m.files.get("cfg.taut")).toBe(canonical);

      const noFile = createMockIo(unformatted);
      expect(await runCli(["format", "--write"], noFile.io)).toBe(2);

      const conflict = createMockIo("", { "cfg.taut": unformatted });
      expect(await runCli(["format", "cfg.taut", "--write", "-o", "out.taut"], conflict.io)).toBe(2);
    });
  });

  describe("recover", () => {
    it("recovers committed records from truncated TAUT without @.", async () => {
      const truncated = "@users[id name]\n1 Alice\n2 Bob\n";
      const m = createMockIo(truncated);
      expect(await runCli(["recover", "--pretty"], m.io)).toBe(0);

      const parsed = JSON.parse(m.getStdout()) as {
        value: { users: Array<{ id: number; name: string }> };
        truncated: boolean;
        activeSection: string | null;
        error: unknown;
      };
      expect(parsed.truncated).toBe(true);
      expect(parsed.activeSection).toBe("users");
      expect(parsed.error).toBeNull();
      expect(parsed.value.users).toEqual([
        { id: 1, name: "Alice" },
        { id: 2, name: "Bob" },
      ]);
    });

    it("reports truncated: false on complete documents", async () => {
      const complete = "@users[id name]\n1 Alice\n@.\n";
      const m = createMockIo(complete);
      expect(await runCli(["recover"], m.io)).toBe(0);
      const parsed = JSON.parse(m.getStdout()) as { truncated: boolean };
      expect(parsed.truncated).toBe(false);
    });
  });

  describe("stats", () => {
    const payload = {
      items: [
        { id: 1, sku: "A1", qty: 2, status: "shipped" },
        { id: 2, sku: "B4", qty: 1, status: "shipped" },
        { id: 3, sku: "C9", qty: 5, status: "pending" },
      ],
    };

    it("renders human-readable comparison table for JSON input", async () => {
      const m = createMockIo(JSON.stringify(payload));
      expect(await runCli(["stats"], m.io)).toBe(0);
      const out = m.getStdout();
      expect(out).toContain("Format");
      expect(out).toContain("TAUT");
      expect(out).toContain("TAUT (no-intern)");
      expect(out).toContain("JSON (min)");
      expect(out).toContain("JSON (pretty)");
      expect(out).toContain("Input: JSON");
    });

    it("auto-detects TAUT input and outputs structured JSON with --json", async () => {
      const enc = createMockIo(JSON.stringify(payload));
      await runCli(["encode"], enc.io);

      const statsIo = createMockIo(enc.getStdout());
      expect(await runCli(["stats", "--json"], statsIo.io)).toBe(0);
      const report = JSON.parse(statsIo.getStdout()) as ReturnType<typeof computeStats>;
      expect(report.inputFormat).toBe("taut");
      expect(report.formats).toHaveLength(4);
      const tautRow = report.formats.find((r) => r.id === "taut");
      const jsonMinRow = report.formats.find((r) => r.id === "json_min");
      expect(tautRow).toBeDefined();
      expect(jsonMinRow).toBeDefined();
      expect(tautRow!.bytes).toBeLessThan(jsonMinRow!.bytes);
      expect(estimateTokens("")).toBe(0);
    });
  });

  describe("validate", () => {
    it("exits 0 on valid core TAUT and supports --quiet and --json", async () => {
      const valid = "@config\na 1\nb true\n@.\n";

      const m1 = createMockIo(valid);
      expect(await runCli(["validate"], m1.io)).toBe(0);
      expect(m1.getStdout()).toContain("Valid TAUT (core): stdin");
      expect(m1.getStderr()).toBe("");

      const m2 = createMockIo(valid);
      expect(await runCli(["validate", "--quiet"], m2.io)).toBe(0);
      expect(m2.getStdout()).toBe("");

      const m3 = createMockIo("", { "cfg.taut": valid });
      expect(await runCli(["validate", "cfg.taut", "--json"], m3.io)).toBe(0);
      expect(JSON.parse(m3.getStdout())).toEqual({ valid: true, mode: "core" });
    });

    it("exits 1 on invalid TAUT and reports structured TautError with --json", async () => {
      const truncated = "@users[id name]\n1 Alice\n";

      const m1 = createMockIo(truncated);
      expect(await runCli(["validate"], m1.io)).toBe(1);
      expect(m1.getStderr()).toContain("Invalid TAUT:");
      expect(m1.getStderr()).toContain("MISSING_EOF_SENTINEL");

      const m2 = createMockIo(truncated);
      expect(await runCli(["validate", "--json"], m2.io)).toBe(1);
      const report = JSON.parse(m2.getStdout()) as {
        valid: boolean;
        mode: string;
        error: { code: string; line: number; column: number };
      };
      expect(report.valid).toBe(false);
      expect(report.mode).toBe("core");
      expect(report.error.code).toBe("MISSING_EOF_SENTINEL");
      expect(report.error.line).toBeGreaterThan(0);
    });

    it("rejects Layer 2 syntax by default and accepts it with --layer2", async () => {
      const patchDoc = "%mode patch\n@config\na 2\n@.\n";

      const strict = createMockIo(patchDoc);
      expect(await runCli(["validate"], strict.io)).toBe(1);
      expect(strict.getStderr()).toContain("PATCH_OP_IN_FULL_MODE");

      const l2 = createMockIo(patchDoc);
      expect(await runCli(["validate", "--layer2", "--json"], l2.io)).toBe(0);
      const parsed = JSON.parse(l2.getStdout()) as {
        valid: boolean;
        mode: string;
        meta: { mode: string };
      };
      expect(parsed.valid).toBe(true);
      expect(parsed.mode).toBe("layer2");
      expect(parsed.meta.mode).toBe("patch");
    });
  });

  describe("patch", () => {
    const baseTaut = "@config\nenv prod\nretries 3\n@users[id name role]\n1 Alice admin\n2 Bob member\n@.\n";
    const patchTaut =
      "%mode patch\n@config\nretries 5\n~env\n@users[id! name role]\n2 Bob maintainer\n3 Carol viewer\n~1\n@.\n";

    it("applies %mode patch onto a TAUT base and outputs Canonical TAUT", async () => {
      const m = createMockIo("", { "base.taut": baseTaut, "delta.taut": patchTaut });
      expect(await runCli(["patch", "base.taut", "delta.taut"], m.io)).toBe(0);

      const dec = createMockIo(m.getStdout());
      expect(await runCli(["decode"], dec.io)).toBe(0);
      expect(JSON.parse(dec.getStdout())).toEqual({
        config: { retries: 5 },
        users: [
          { id: 2, name: "Bob", role: "maintainer" },
          { id: 3, name: "Carol", role: "viewer" },
        ],
      });
    });

    it("accepts JSON base, supports --pretty JSON output, and reads patch from stdin", async () => {
      const baseJson = JSON.stringify({ config: { env: "prod", retries: 3 }, users: [{ id: 1, name: "Alice", role: "admin" }] });
      const m = createMockIo(patchTaut, { "base.json": baseJson });
      expect(await runCli(["patch", "base.json", "-", "--pretty"], m.io)).toBe(0);
      expect(JSON.parse(m.getStdout())).toEqual({
        config: { retries: 5 },
        users: [
          { id: 2, name: "Bob", role: "maintainer" },
          { id: 3, name: "Carol", role: "viewer" },
        ],
      });
    });

    it("supports --write in place and validates argument constraints", async () => {
      const m = createMockIo("", { "base.taut": baseTaut, "delta.taut": patchTaut });
      expect(await runCli(["patch", "base.taut", "delta.taut", "--write"], m.io)).toBe(0);
      expect(m.getStdout()).toBe("");
      expect(m.files.get("base.taut")).toContain("retries 5");
      expect(m.files.get("base.taut")).not.toContain("Alice");

      const missingArg = createMockIo();
      expect(await runCli(["patch", "base.taut"], missingArg.io)).toBe(2);

      const bothStdin = createMockIo();
      expect(await runCli(["patch", "-", "-"], bothStdin.io)).toBe(2);

      const writeStdin = createMockIo(baseTaut, { "delta.taut": patchTaut });
      expect(await runCli(["patch", "-", "delta.taut", "--write"], writeStdin.io)).toBe(2);

      const nonPatch = createMockIo("", { "base.taut": baseTaut, "full.taut": "@config\nretries 9\n@.\n" });
      expect(await runCli(["patch", "base.taut", "full.taut"], nonPatch.io)).toBe(1);
      expect(nonPatch.getStderr()).toContain("PATCH_OP_IN_FULL_MODE");
    });
  });

  describe("gbnf", () => {
    const sampleSchema = JSON.stringify({
      title: "Users",
      type: "object",
      required: ["users"],
      properties: {
        users: {
          type: "array",
          minItems: 1,
          items: {
            type: "object",
            required: ["id", "name"],
            properties: {
              id: { type: "integer", minimum: 1, "x-taut-pk": true },
              name: { type: "string" },
              active: { type: "boolean" },
            },
          },
        },
      },
    });

    it("compiles a JSON Schema from stdin into a dedicated TAUT GBNF grammar", async () => {
      const m = createMockIo(sampleSchema);
      expect(await runCli(["gbnf"], m.io)).toBe(0);
      const out = m.getStdout();
      expect(out).toContain("root ::=");
      expect(out).toContain("@users[active:b? id!:i name:s]");
      expect(out).toContain("@.\\n");
    });

    it("supports --no-type-hints, --no-comments, --json, and -o/--output", async () => {
      const m1 = createMockIo("", { "schema.json": sampleSchema });
      expect(await runCli(["gbnf", "schema.json", "--no-type-hints", "--no-comments", "-o", "out.gbnf"], m1.io)).toBe(0);
      const gbnf = m1.files.get("out.gbnf")!;
      expect(gbnf).toContain("@users[active id name]");
      expect(gbnf).not.toContain("# Generated by");

      const m2 = createMockIo(sampleSchema);
      expect(await runCli(["gbnf", "--json"], m2.io)).toBe(0);
      const payload = JSON.parse(m2.getStdout()) as {
        grammar: string;
        stats: { tableCount: number; ruleCount: number };
        validation: { valid: boolean };
      };
      expect(payload.stats.tableCount).toBe(1);
      expect(payload.validation.valid).toBe(true);
      expect(payload.grammar).toContain("root ::=");
    });

    it("returns exit code 1 on invalid or unsatisfiable JSON Schema", async () => {
      const m = createMockIo("false");
      expect(await runCli(["gbnf"], m.io)).toBe(1);
      expect(m.getStderr()).toContain("E_UNSATISFIABLE_SCHEMA");
    });
  });

  describe("encode --from jsonl", () => {
    const sampleJsonl = [
      '{"id":1,"level":"info","msg":"boot"}',
      "",
      '{"id":2,"level":"warn","msg":"slow query"}',
      '{"id":3,"level":"error","msg":"timeout"}',
    ].join("\r\n");

    it("converts JSONL from stdin into a root TAUT table and round-trips cleanly", async () => {
      const enc = createMockIo(sampleJsonl);
      expect(await runCli(["encode", "--from", "jsonl"], enc.io)).toBe(0);
      const tautOut = enc.getStdout();
      expect(tautOut).toContain("@[id level msg]");
      expect(tautOut.trimEnd().endsWith("@.")).toBe(true);

      const dec = createMockIo(tautOut);
      expect(await runCli(["decode"], dec.io)).toBe(0);
      expect(JSON.parse(dec.getStdout())).toEqual([
        { id: 1, level: "info", msg: "boot" },
        { id: 2, level: "warn", msg: "slow query" },
        { id: 3, level: "error", msg: "timeout" },
      ]);
    });

    it("auto-detects .jsonl and .ndjson files and supports --root <key>", async () => {
      const m1 = createMockIo("", { "events.jsonl": sampleJsonl });
      expect(await runCli(["encode", "events.jsonl", "--root", "events"], m1.io)).toBe(0);
      expect(m1.getStdout()).toContain("@events[id level msg]");

      const dec = createMockIo(m1.getStdout());
      expect(await runCli(["decode"], dec.io)).toBe(0);
      expect(JSON.parse(dec.getStdout())).toEqual({
        events: [
          { id: 1, level: "info", msg: "boot" },
          { id: 2, level: "warn", msg: "slow query" },
          { id: 3, level: "error", msg: "timeout" },
        ],
      });

      const m2 = createMockIo("", { "stream.ndjson": '{"a":1}\n{"a":2}\n' });
      expect(await runCli(["encode", "stream.ndjson"], m2.io)).toBe(0);
      expect(m2.getStdout()).toContain("@[a]");
    });

    it("handles empty JSONL streams and reports 1-based line numbers on syntax errors", async () => {
      const empty = createMockIo("\n   \n\r\n");
      expect(await runCli(["encode", "--from", "jsonl"], empty.io)).toBe(0);
      expect(empty.getStdout()).toBe("@= []\n@.\n");
      expect(parseJsonl("")).toEqual([]);

      const bad = createMockIo('{"ok":1}\n{bad json}\n');
      expect(await runCli(["encode", "--from", "jsonl"], bad.io)).toBe(1);
      expect(bad.getStderr()).toContain("JSONL line 2");
    });

    it("validates --from and --root CLI usage errors with exit code 2", async () => {
      const badFrom = createMockIo("{}");
      expect(await runCli(["encode", "--from", "csv"], badFrom.io)).toBe(2);
      expect(badFrom.getStderr()).toContain('Unknown --from format "csv"');

      const rootOnJson = createMockIo("{}");
      expect(await runCli(["encode", "--root", "items"], rootOnJson.io)).toBe(2);
      expect(rootOnJson.getStderr()).toContain("--root can only be used with JSONL");

      const emptyRoot = createMockIo('{"a":1}');
      expect(await runCli(["encode", "--from", "jsonl", "--root", ""], emptyRoot.io)).toBe(2);
      expect(emptyRoot.getStderr()).toContain("non-empty key name");
    });
  });

  describe("stats --tokenizer", () => {
    const payload = { users: [{ id: 1, name: "Alice" }, { id: 2, name: "Bob" }] };

    it("supports exact tokenizer adapters and updates table header and JSON report", async () => {
      const mockTokenizer: TokenizerAdapter = {
        id: "cl100k_base",
        mode: "exact",
        note: "Exact cl100k_base BPE via gpt-tokenizer",
        count: (text: string) => Math.max(1, Math.ceil(text.length / 3)),
      };

      const mTable = createMockIo(JSON.stringify(payload), {}, async (name) => {
        expect(name).toBe("cl100k");
        return mockTokenizer;
      });
      expect(await runCli(["stats", "--tokenizer", "cl100k"], mTable.io)).toBe(0);
      expect(mTable.getStdout()).toContain("Tokens (cl100k_base)");
      expect(mTable.getStdout()).toContain("Exact cl100k_base BPE via gpt-tokenizer");

      const mJson = createMockIo(JSON.stringify(payload), {}, async () => mockTokenizer);
      expect(await runCli(["stats", "-t", "cl100k", "--json"], mJson.io)).toBe(0);
      const report = JSON.parse(mJson.getStdout()) as ReturnType<typeof computeStats>;
      expect(report.tokenizer).toBe("cl100k_base");
      expect(report.tokenizerMode).toBe("exact");
      expect(report.tokenizerNote).toBe("Exact cl100k_base BPE via gpt-tokenizer");
    });

    it("resolves built-in estimate and optional tokenizer packages via loader", async () => {
      const est = await resolveTokenizer("estimate");
      expect(est.id).toBe("estimate");
      expect(est.mode).toBe("estimate");

      const o200k = await resolveTokenizer("o200k", {
        loadModule: async (specifier) => {
          expect(specifier).toBe("gpt-tokenizer/encoding/o200k_base");
          return { encode: (text: string) => Array.from(text) };
        },
      });
      expect(o200k.id).toBe("o200k_base");
      expect(o200k.mode).toBe("exact");
      expect(o200k.count("hello")).toBe(5);

      const llama = await resolveTokenizer("llama3", {
        loadModule: async (specifier) => {
          expect(specifier).toBe("llama3-tokenizer-js");
          return { default: { encode: (text: string) => text.split(/\s+/) } };
        },
      });
      expect(llama.id).toBe("llama3");
      expect(llama.count("one two three")).toBe(3);

      await expect(
        resolveTokenizer("mistral", {
          loadModule: async () => {
            throw new Error("Cannot find package");
          },
        }),
      ).rejects.toBeInstanceOf(MissingTokenizerPackageError);

      await expect(resolveTokenizer("bogus")).rejects.toBeInstanceOf(UnknownTokenizerError);
    });

    it("returns exit code 2 for unknown tokenizer and exit code 1 for missing package", async () => {
      const unknown = createMockIo(JSON.stringify(payload));
      expect(await runCli(["stats", "--tokenizer", "nonexistent"], unknown.io)).toBe(2);
      expect(unknown.getStderr()).toContain('Unknown tokenizer "nonexistent"');

      const missing = createMockIo(JSON.stringify(payload), {}, async () => {
        throw new MissingTokenizerPackageError("o200k_base", "gpt-tokenizer");
      });
      expect(await runCli(["stats", "--tokenizer", "o200k"], missing.io)).toBe(1);
      expect(missing.getStderr()).toContain("npm install gpt-tokenizer");
    });
  });

  describe("real filesystem integration", () => {
    it("reads and writes real files via default IO", async () => {
      const dir = await mkdtemp(join(tmpdir(), "taut-cli-test-"));
      try {
        const jsonPath = join(dir, "sample.json");
        const tautPath = join(dir, "sample.taut");
        const patchPath = join(dir, "delta.taut");
        const decodedPath = join(dir, "decoded.json");

        await writeFile(jsonPath, JSON.stringify({ hello: "world", count: 42 }), "utf8");
        expect(await runCli(["encode", jsonPath, "-o", tautPath])).toBe(0);
        expect(await runCli(["validate", tautPath, "--quiet"])).toBe(0);
        expect(await runCli(["format", tautPath, "--check"])).toBe(0);

        await writeFile(patchPath, "%mode patch\ncount 43\n@.\n", "utf8");
        expect(await runCli(["patch", tautPath, patchPath, "--write"])).toBe(0);
        expect(await runCli(["decode", tautPath, "-o", decodedPath])).toBe(0);

        const decoded = JSON.parse(await readFile(decodedPath, "utf8")) as Record<string, unknown>;
        expect(decoded).toEqual({ hello: "world", count: 43 });
      } finally {
        await rm(dir, { recursive: true, force: true });
      }
    });
  });
});
