import { describe, expect, it } from "vitest";
import { parseCore, stringify as tautStringify } from "@taut-format/core";
import {
  compileSchemaToGbnf,
  validateGbnf,
  type JsonSchema,
} from "../src/index.js";
import { compileEarley } from "./earley.js";

describe("@taut-format/schema-gbnf edge cases & validator", () => {
  it("quotes reserved-word and special-character object/column keys properly", () => {
    const schema: JsonSchema = {
      type: "object",
      required: ["first name", "true", "rows"],
      properties: {
        "first name": { type: "string" },
        true: { type: "boolean" },
        rows: {
          type: "array",
          minItems: 1,
          items: {
            type: "object",
            required: ["a.b", "null"],
            properties: {
              "a.b": { type: "integer" },
              null: { type: "string" },
            },
          },
        },
      },
    };

    const compiled = compileSchemaToGbnf(schema);
    expect(validateGbnf(compiled.grammar).valid).toBe(true);
    const earley = compileEarley(compiled.grammar);

    const taut = [
      "\"first name\" \"Ada\"",
      "\"true\" false",
      "@rows[\"a.b\":i \"null\":s]",
      "7 \"val\"",
      "@.",
      "",
    ].join("\n");

    expect(earley.accepts(taut)).toEqual({ accepted: true, ambiguous: false });
    expect(parseCore(taut)).toEqual({
      "first name": "Ada",
      true: false,
      rows: [{ "a.b": 7, null: "val" }],
    });
  });

  it("supports additionalProperties (boolean true and typed schema)", () => {
    const schema: JsonSchema = {
      type: "object",
      required: ["id"],
      properties: {
        id: { type: "integer" },
      },
      additionalProperties: { type: "integer" },
    };

    const compiled = compileSchemaToGbnf(schema);
    expect(validateGbnf(compiled.grammar).valid).toBe(true);
    const earley = compileEarley(compiled.grammar);

    const valid = "id 1\nextra_a 10\nextra_b -5\n@.\n";
    expect(earley.accepts(valid).accepted).toBe(true);
    expect(parseCore(valid)).toEqual({ id: 1, extra_a: 10, extra_b: -5 });

    const invalid = "id 1\nextra_a \"not-an-int\"\n@.\n";
    expect(earley.accepts(invalid).accepted).toBe(false);
  });

  it("collapses intermediate parent headers when parent has no direct keys", () => {
    const schema: JsonSchema = {
      type: "object",
      required: ["a"],
      properties: {
        a: {
          type: "object",
          required: ["b"],
          properties: {
            b: {
              type: "object",
              required: ["x"],
              properties: {
                x: { type: "integer" },
              },
            },
          },
        },
      },
    };

    const compiled = compileSchemaToGbnf(schema);
    expect(validateGbnf(compiled.grammar).valid).toBe(true);
    expect(compiled.grammar).toContain("@a.b\\n");
    expect(compiled.grammar).not.toContain("@a\\n");

    const earley = compileEarley(compiled.grammar);
    const taut = "@a.b\nx 99\n@.\n";
    expect(earley.accepts(taut)).toEqual({ accepted: true, ambiguous: false });
    expect(parseCore(taut)).toEqual({ a: { b: { x: 99 } } });
  });

  it("enforces minLength/maxLength and useCurlyQuantifiers option", () => {
    const schema: JsonSchema = {
      type: "object",
      required: ["code"],
      properties: {
        code: { type: "string", minLength: 2, maxLength: 4 },
      },
    };

    const expanded = compileSchemaToGbnf(schema, { useCurlyQuantifiers: false });
    expect(validateGbnf(expanded.grammar).valid).toBe(true);
    expect(expanded.grammar).not.toContain("{2,4}");

    const curly = compileSchemaToGbnf(schema, { useCurlyQuantifiers: true });
    expect(validateGbnf(curly.grammar).valid).toBe(true);
    expect(curly.grammar).toContain("{2,4}");

    for (const g of [expanded.grammar, curly.grammar]) {
      const earley = compileEarley(g);
      expect(earley.accepts("code \"ab\"\n@.\n").accepted).toBe(true);
      expect(earley.accepts("code \"abcd\"\n@.\n").accepted).toBe(true);
      expect(earley.accepts("code \"a\"\n@.\n").accepted).toBe(false);
      expect(earley.accepts("code \"abcde\"\n@.\n").accepted).toBe(false);
    }
  });

  it("accepts canonical @taut-format/core stringify() outputs for conforming JSON records", () => {
    const schema: JsonSchema = {
      type: "object",
      required: ["service", "metrics"],
      properties: {
        service: { type: "string" },
        metrics: {
          type: "array",
          minItems: 2,
          items: {
            type: "object",
            required: ["name", "value"],
            properties: {
              name: { type: "string" },
              value: { type: "number" },
              unit: { enum: ["ms", "bytes", "pct"] },
            },
          },
        },
      },
    };

    const compiled = compileSchemaToGbnf(schema, {
      emitTypeHints: false,
      stringStyle: "bare-or-quoted",
    });
    expect(validateGbnf(compiled.grammar).valid).toBe(true);
    const earley = compileEarley(compiled.grammar);

    const payload = {
      service: "auth-gateway",
      metrics: [
        { name: "p99_latency", value: 12.4, unit: "ms" },
        { name: "heap_used", value: 4096, unit: "bytes" },
        { name: "error_rate", value: 0.01 },
      ],
    };
    const canonical = tautStringify(payload, { intern: false });
    expect(earley.accepts(canonical).accepted).toBe(true);
    expect(parseCore(canonical)).toEqual(payload);
  });

  it("validateGbnf catches structural and syntax errors in hand-written GBNF", () => {
    // Missing root
    const noRoot = validateGbnf('foo ::= "bar"\n');
    expect(noRoot.valid).toBe(false);
    expect(noRoot.hasRoot).toBe(false);

    // Undefined reference
    const undef = validateGbnf("root ::= missing-rule\n");
    expect(undef.valid).toBe(false);
    expect(undef.undefinedRefs).toEqual(["missing-rule"]);

    // Unreachable rule
    const unreach = validateGbnf('root ::= "a"\ndead ::= "b"\n');
    expect(unreach.valid).toBe(false);
    expect(unreach.unreachableRules).toEqual(["dead"]);

    // Left recursion
    const leftRec = validateGbnf('root ::= root "a" | "b"\n');
    expect(leftRec.valid).toBe(false);
    expect(leftRec.leftRecursiveRules).toContain("root");

    // Nullable unbounded loop
    const nullLoop = validateGbnf('root ::= ("a"?)*\n');
    expect(nullLoop.valid).toBe(false);
    expect(nullLoop.nullableLoops).toContain("root");

    // Parse error
    const badSyntax = validateGbnf("root ::= \"unterminated\n");
    expect(badSyntax.valid).toBe(false);
    expect(badSyntax.parseError).toBeDefined();
  });

  it("compiles recursive $ref with Draft 2020-12 metadata siblings without infinite recursion", () => {
    const selfRecursive: JsonSchema = {
      type: "object",
      required: ["head"],
      properties: {
        head: { $ref: "#/$defs/Node", description: "Root node" },
      },
      $defs: {
        Node: {
          type: "object",
          required: ["value"],
          properties: {
            value: { type: "integer" },
            next: {
              $ref: "#/$defs/Node",
              description: "Next linked-list node",
              title: "NextNode",
            },
          },
        },
      },
    };

    const gbnf1 = compileSchemaToGbnf(selfRecursive);
    const val1 = validateGbnf(gbnf1.grammar);
    expect(val1.valid).toBe(true);

    const mutualRecursive: JsonSchema = {
      type: "object",
      required: ["entry"],
      properties: {
        entry: { $ref: "#/$defs/Alpha", title: "Entry" },
      },
      $defs: {
        Alpha: {
          type: "object",
          required: ["name"],
          properties: {
            name: { type: "string" },
            beta: { $ref: "#/$defs/Beta", description: "Pointer to Beta" },
          },
        },
        Beta: {
          type: "object",
          required: ["count"],
          properties: {
            count: { type: "integer" },
            alpha: { $ref: "#/$defs/Alpha", description: "Back-pointer to Alpha" },
          },
        },
      },
    };

    const gbnf2 = compileSchemaToGbnf(mutualRecursive);
    const val2 = validateGbnf(gbnf2.grammar);
    expect(val2.valid).toBe(true);
  });
});
