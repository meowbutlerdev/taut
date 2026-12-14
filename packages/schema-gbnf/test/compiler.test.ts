import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { parseCore } from "@taut-format/core";
import {
  compileSchemaToGbnf,
  SchemaGbnfError,
  validateGbnf,
  type GbnfCompileOptions,
  type JsonSchema,
} from "../src/index.js";
import { compileEarley } from "./earley.js";

const __dirname = dirname(fileURLToPath(import.meta.url));
const GENERIC_TAUT_GBNF = readFileSync(join(__dirname, "../../../spec/taut.gbnf"), "utf8");
const genericEarley = compileEarley(GENERIC_TAUT_GBNF);

/**
 * Helper that verifies all three formal invariants on a compiled grammar:
 *   1. Static validation passes (0 undefined refs, 0 unreachable, 0 left-rec, 0 nullable loops)
 *   2. Every `validSamples` string is accepted by G_S, accepted by `spec/taut.gbnf`,
 *      and parses via `@taut-format/core` `parseCore()` to expected JSON (when provided).
 *   3. Every `invalidSamples` string is rejected by G_S.
 */
function verifySchemaGrammar(
  schema: JsonSchema,
  cases: {
    options?: GbnfCompileOptions;
    valid: Array<{ taut: string; expected?: unknown }>;
    invalid: string[];
  },
) {
  const compiled = compileSchemaToGbnf(schema, cases.options);
  const report = validateGbnf(compiled.grammar);
  expect(report.valid, `Static GBNF errors: ${JSON.stringify(report)}\n${compiled.grammar}`).toBe(true);
  expect(report.undefinedRefs).toEqual([]);
  expect(report.unreachableRules).toEqual([]);
  expect(report.leftRecursiveRules).toEqual([]);
  expect(report.nullableLoops).toEqual([]);

  const earley = compileEarley(compiled.grammar);

  for (const sample of cases.valid) {
    const res = earley.accepts(sample.taut);
    expect(res.accepted, `Expected schema GBNF to accept:\n${sample.taut}\nGrammar:\n${compiled.grammar}`).toBe(true);
    expect(res.ambiguous, `Expected unambiguous derivation for:\n${sample.taut}`).toBe(false);

    // Subset invariant: L(G_S) <= L(spec/taut.gbnf)
    const genRes = genericEarley.accepts(sample.taut);
    expect(genRes.accepted, `Expected spec/taut.gbnf to accept:\n${sample.taut}`).toBe(true);

    // Core parser soundness invariant
    const parsed = parseCore(sample.taut);
    if (sample.expected !== undefined) {
      expect(parsed).toEqual(sample.expected);
    }
  }

  for (const bad of cases.invalid) {
    const res = earley.accepts(bad);
    expect(res.accepted, `Expected schema GBNF to REJECT:\n${bad}\nGrammar:\n${compiled.grammar}`).toBe(false);
  }

  return compiled;
}

describe("@taut-format/schema-gbnf", () => {
  it("compiles root primitive schemas with @= syntax and @. EOF", () => {
    verifySchemaGrammar(
      { type: "integer", minimum: 0 },
      {
        valid: [
          { taut: "@= 0\n@.\n", expected: 0 },
          { taut: "@= 42\n@.\n", expected: 42 },
        ],
        invalid: [
          "@= -5\n@.\n",
          "@= 3.14\n@.\n",
          "@= \"42\"\n@.\n",
          "@= 42\n", // missing @.
        ],
      },
    );

    verifySchemaGrammar(
      { type: "boolean" },
      {
        valid: [
          { taut: "@= true\n@.\n", expected: true },
          { taut: "@= false\n@.\n", expected: false },
        ],
        invalid: ["@= null\n@.\n", "@= \"true\"\n@.\n", "@= 1\n@.\n"],
      },
    );
  });

  it("handles enum & const with Norway-safe canonical bare/quoted literals", () => {
    const schema: JsonSchema = {
      type: "object",
      required: ["status", "keyword", "version"],
      properties: {
        status: { enum: ["open", "in_progress", "closed", "needs review"] },
        keyword: { enum: ["true", "false", "null", "123", "ok"] },
        version: { const: 2 },
      },
    };

    verifySchemaGrammar(schema, {
      valid: [
        {
          taut: "keyword \"true\"\nstatus open\nversion 2\n@.\n",
          expected: { keyword: "true", status: "open", version: 2 },
        },
        {
          taut: "keyword ok\nstatus \"needs review\"\nversion 2\n@.\n",
          expected: { keyword: "ok", status: "needs review", version: 2 },
        },
      ],
      invalid: [
        // Unquoted `true` must be rejected because schema enum holds string "true", not bool
        "keyword true\nstatus open\nversion 2\n@.\n",
        // Unknown enum member
        "keyword ok\nstatus archived\nversion 2\n@.\n",
        // Wrong const value
        "keyword ok\nstatus open\nversion 3\n@.\n",
      ],
    });
  });

  it("compiles table-eligible object arrays with locked N columns, type hints, PK (!), absent (~), and null", () => {
    const schema: JsonSchema = {
      title: "UserDirectory",
      type: "object",
      required: ["org", "users"],
      properties: {
        org: { type: "string" },
        users: {
          type: "array",
          minItems: 1,
          maxItems: 3,
          items: {
            type: "object",
            required: ["id", "name"],
            properties: {
              id: { type: "integer", minimum: 1, "x-taut-pk": true },
              name: { type: "string" },
              active: { type: "boolean" },
              email: { type: ["string", "null"] },
              tags: { type: "array", items: { enum: ["admin", "dev", "ops"] } },
            },
          },
        },
      },
    };

    const compiled = verifySchemaGrammar(schema, {
      valid: [
        {
          taut: [
            "org \"Acme\"",
            "@users[active:b? email:s? id!:i name:s tags:a?]",
            "true \"a@acme.dev\" 1 \"Alice\" [admin dev]",
            "~ null 2 \"Bob\" []",
            "false ~ 3 \"Carol\" ~",
            "@.",
            "",
          ].join("\n"),
          expected: {
            org: "Acme",
            users: [
              { active: true, email: "a@acme.dev", id: 1, name: "Alice", tags: ["admin", "dev"] },
              { email: null, id: 2, name: "Bob", tags: [] },
              { active: false, id: 3, name: "Carol" },
            ],
          },
        },
      ],
      invalid: [
        // Missing required column (only 4 cells instead of 5)
        "org \"Acme\"\n@users[active:b? email:s? id!:i name:s tags:a?]\ntrue null 1 \"Alice\"\n@.\n",
        // Absent (~) in required `name` column
        "org \"Acme\"\n@users[active:b? email:s? id!:i name:s tags:a?]\ntrue null 1 ~ []\n@.\n",
        // `null` in non-nullable `active` column
        "org \"Acme\"\n@users[active:b? email:s? id!:i name:s tags:a?]\nnull null 1 \"Alice\" []\n@.\n",
        // 0 rows violates minItems: 1
        "org \"Acme\"\n@users[active:b? email:s? id!:i name:s tags:a?]\n@.\n",
        // 4 rows violates maxItems: 3
        [
          "org \"Acme\"",
          "@users[active:b? email:s? id!:i name:s tags:a?]",
          "~ ~ 1 \"A\" ~",
          "~ ~ 2 \"B\" ~",
          "~ ~ 3 \"C\" ~",
          "~ ~ 4 \"D\" ~",
          "@.",
          "",
        ].join("\n"),
      ],
    });

    expect(compiled.stats.tableCount).toBe(1);
    expect(compiled.grammar).toContain("@users[active:b? email:s? id!:i name:s tags:a?]");
  });

  it("supports empty root and nested tables when minItems is 0 and emitTypeHints is false", () => {
    const schema: JsonSchema = {
      type: "array",
      items: {
        type: "object",
        required: ["id"],
        properties: {
          id: { type: "integer" },
          label: { type: "string" },
        },
      },
    };

    const compiled = verifySchemaGrammar(schema, {
      options: { emitTypeHints: false },
      valid: [
        { taut: "@[id label]\n@.\n", expected: [] },
        { taut: "@[id label]\n1 \"ok\"\n2 ~\n@.\n", expected: [{ id: 1, label: "ok" }, { id: 2 }] },
      ],
      invalid: [
        "@[id:i label:s?]\n1 \"ok\"\n@.\n", // type hints disabled
      ],
    });

    expect(compiled.grammar).toContain("@[id label]");
  });

  it("compiles nested object sections and nullable objects without ambiguity", () => {
    const schema: JsonSchema = {
      type: "object",
      required: ["name", "db"],
      properties: {
        name: { type: "string" },
        db: {
          type: "object",
          required: ["host", "port"],
          properties: {
            host: { type: "string" },
            port: { type: "integer", minimum: 1 },
            tls: {
              type: "object",
              required: ["enabled"],
              properties: {
                enabled: { type: "boolean" },
              },
            },
          },
        },
        cache: {
          type: ["object", "null"],
          required: ["ttl"],
          properties: {
            ttl: { type: "integer", minimum: 0 },
            prefix: { type: "string" },
          },
        },
      },
    };

    verifySchemaGrammar(schema, {
      valid: [
        {
          taut: [
            "cache {prefix \"app\" ttl 60}",
            "name \"api\"",
            "@db",
            "host \"localhost\"",
            "port 5432",
            "@db.tls",
            "enabled true",
            "@.",
            "",
          ].join("\n"),
          expected: {
            cache: { prefix: "app", ttl: 60 },
            name: "api",
            db: { host: "localhost", port: 5432, tls: { enabled: true } },
          },
        },
        {
          taut: [
            "cache null",
            "name \"api\"",
            "@db",
            "host \"localhost\"",
            "port 5432",
            "@.",
            "",
          ].join("\n"),
          expected: {
            cache: null,
            name: "api",
            db: { host: "localhost", port: 5432 },
          },
        },
        {
          taut: [
            "name \"api\"",
            "@db",
            "host \"localhost\"",
            "port 5432",
            "@.",
            "",
          ].join("\n"),
          expected: {
            name: "api",
            db: { host: "localhost", port: 5432 },
          },
        },
      ],
      invalid: [
        // Missing required db section
        "name \"api\"\n@.\n",
        // Leading space in inline object
        "cache { ttl 60}\nname \"api\"\n@db\nhost \"localhost\"\nport 5432\n@.\n",
      ],
    });
  });

  it("compiles complex nested object arrays as @path[] cursor sections with sub-tables", () => {
    const schema: JsonSchema = {
      type: "object",
      required: ["orders"],
      properties: {
        orders: {
          type: "array",
          minItems: 1,
          items: {
            type: "object",
            required: ["orderId", "items"],
            properties: {
              orderId: { type: "string" },
              items: {
                type: "array",
                minItems: 1,
                items: {
                  type: "object",
                  required: ["sku", "qty"],
                  properties: {
                    sku: { type: "string" },
                    qty: { type: "integer", minimum: 1 },
                  },
                },
              },
            },
          },
        },
      },
    };

    verifySchemaGrammar(schema, {
      valid: [
        {
          taut: [
            "@orders[]",
            "orderId \"ORD-1\"",
            "@orders[].items[qty:i sku:s]",
            "2 \"A1\"",
            "1 \"B2\"",
            "@orders[]",
            "orderId \"ORD-2\"",
            "@orders[].items[qty:i sku:s]",
            "5 \"C3\"",
            "@.",
            "",
          ].join("\n"),
          expected: {
            orders: [
              { orderId: "ORD-1", items: [{ qty: 2, sku: "A1" }, { qty: 1, sku: "B2" }] },
              { orderId: "ORD-2", items: [{ qty: 5, sku: "C3" }] },
            ],
          },
        },
      ],
      invalid: [
        // Empty orders violates minItems: 1
        "@.\n",
        // Missing nested sub-table
        "@orders[]\norderId \"ORD-1\"\n@.\n",
      ],
    });
  });

  it("resolves $defs/$ref, allOf, anyOf, and recursive tree schemas without left recursion", () => {
    const schema: JsonSchema = {
      $defs: {
        Node: {
          type: "object",
          required: ["name"],
          properties: {
            name: { type: "string" },
            children: {
              type: "array",
              items: { $ref: "#/$defs/Node" },
            },
          },
        },
        Timestamped: {
          type: "object",
          required: ["createdAt"],
          properties: {
            createdAt: { type: "string", format: "date" },
          },
        },
      },
      allOf: [
        { $ref: "#/$defs/Timestamped" },
        {
          type: "object",
          required: ["tree"],
          properties: {
            tree: { $ref: "#/$defs/Node" },
            note: { anyOf: [{ type: "string" }, { type: "null" }] },
          },
        },
      ],
    };

    verifySchemaGrammar(schema, {
      valid: [
        {
          taut: [
            "createdAt \"2026-12-14\"",
            "note null",
            "@tree",
            "children [{children [{name \"leaf\"}] name \"branch\"}]",
            "name \"root\"",
            "@.",
            "",
          ].join("\n"),
          expected: {
            createdAt: "2026-12-14",
            note: null,
            tree: {
              name: "root",
              children: [{ name: "branch", children: [{ name: "leaf" }] }],
            },
          },
        },
      ],
      invalid: [
        // Invalid date format
        "createdAt \"not-a-date\"\n@tree\nname \"root\"\n@.\n",
      ],
    });
  });

  it("handles all-optional inline objects with exact single spaces and zero ambiguity", () => {
    const schema: JsonSchema = {
      type: "object",
      required: ["meta"],
      properties: {
        meta: {
          type: ["object", "null"],
          properties: {
            a: { type: "integer" },
            b: { type: "boolean" },
            c: { type: "string" },
          },
        },
      },
    };

    verifySchemaGrammar(schema, {
      valid: [
        { taut: "meta {}\n@.\n", expected: { meta: {} } },
        { taut: "meta {a 1}\n@.\n", expected: { meta: { a: 1 } } },
        { taut: "meta {b true}\n@.\n", expected: { meta: { b: true } } },
        { taut: "meta {c \"x\"}\n@.\n", expected: { meta: { c: "x" } } },
        { taut: "meta {a 1 c \"x\"}\n@.\n", expected: { meta: { a: 1, c: "x" } } },
        { taut: "meta {a 1 b false c \"x\"}\n@.\n", expected: { meta: { a: 1, b: false, c: "x" } } },
        { taut: "meta null\n@.\n", expected: { meta: null } },
      ],
      invalid: [
        "meta { a 1}\n@.\n",
        "meta {a 1 }\n@.\n",
        "meta {a 1  c \"x\"}\n@.\n",
      ],
    });
  });

  it("supports prefixItems tuples, string formats, multiline strings, envelope, and interning", () => {
    const schema: JsonSchema = {
      type: "object",
      required: ["coords", "id", "body"],
      properties: {
        coords: {
          type: "array",
          prefixItems: [{ type: "number" }, { type: "number" }],
          items: false,
        },
        id: { type: "string", format: "uuid" },
        body: { type: "string", "x-taut-multiline": true },
      },
    };

    verifySchemaGrammar(schema, {
      options: { allowEnvelope: true, allowInterning: true },
      valid: [
        {
          taut: [
            "%v 1",
            "body |",
            "|line one",
            "|line two",
            "coords [37.5665 126.978]",
            "id \"550e8400-e29b-41d4-a716-446655440000\"",
            "@.",
            "",
          ].join("\n"),
          expected: {
            body: "line one\nline two",
            coords: [37.5665, 126.978],
            id: "550e8400-e29b-41d4-a716-446655440000",
          },
        },
      ],
      invalid: [
        // 3rd element in closed tuple
        "body \"hi\"\ncoords [1 2 3]\nid \"550e8400-e29b-41d4-a716-446655440000\"\n@.\n",
        // Bad UUID
        "body \"hi\"\ncoords [1 2]\nid \"not-a-uuid\"\n@.\n",
      ],
    });
  });

  it("throws typed SchemaGbnfError on unsatisfiable or external-$ref schemas", () => {
    expect(() => compileSchemaToGbnf(false)).toThrow(SchemaGbnfError);
    expect(() =>
      compileSchemaToGbnf({ $ref: "https://example.com/schema.json" }),
    ).toThrow(/E_UNSUPPORTED_REF/);
    expect(() =>
      compileSchemaToGbnf({ $ref: "#/$defs/DoesNotExist" }),
    ).toThrow(/E_REF_NOT_FOUND/);
    expect(() =>
      compileSchemaToGbnf({ enum: [] }),
    ).toThrow(/E_UNSATISFIABLE_SCHEMA/);
  });
});
