import { stringify } from "@taut-format/core";
import { describe, expect, it } from "vitest";
import { createStructuredOutputSpec } from "../src/index.js";

describe("createStructuredOutputSpec", () => {
  it("builds a validated GBNF grammar, system prompt, llama.cpp params, and bound parser", () => {
    const schema = {
      type: "object" as const,
      properties: {
        users: {
          type: "array" as const,
          items: {
            type: "object" as const,
            properties: {
              id: { type: "integer" as const },
              name: { type: "string" as const },
              active: { type: "boolean" as const },
            },
            required: ["id", "name", "active"],
          },
        },
      },
      required: ["users"],
    };

    const spec = createStructuredOutputSpec<{
      users: Array<{ id: number; name: string; active: boolean }>;
    }>(schema, {
      instruction: "Extract users from the provided text.",
    });

    expect(spec.validation.valid).toBe(true);
    expect(spec.gbnf).toContain("root ::=");
    expect(spec.toLlamaCppParams()).toEqual({ grammar: spec.gbnf });
    expect(spec.systemPrompt).toContain("Extract users from the provided text.");
    expect(spec.systemPrompt).toContain("Target JSON Schema:");

    const sample = {
      users: [
        { id: 1, name: "Alice", active: true },
        { id: 2, name: "Bob", active: false },
      ],
    };
    const parsed = spec.parse(stringify(sample));
    expect(parsed.ok).toBe(true);
    if (parsed.ok) {
      expect(parsed.value).toEqual(sample);
    }

    const recovered = spec.recover("@users[active id name]\ntrue 1 Alice\nfalse 2 Bo");
    expect(recovered.truncated).toBe(true);
    expect(recovered.value).toEqual({
      users: [{ active: true, id: 1, name: "Alice" }],
    });
  });
});
