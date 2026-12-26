import { describe, expect, it } from "vitest";
import { parseModelOutput, stripCodeFence } from "../src/index.js";

describe("parseModelOutput & stripCodeFence", () => {
  it("parses complete TAUT output including Markdown code fences", () => {
    const raw = "```taut\n@users[id name]\n1 Alice\n2 Bob\n@.\n```";
    const res = parseModelOutput<{ users: Array<{ id: number; name: string }> }>(raw);

    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.format).toBe("taut");
      expect(res.truncated).toBe(false);
      expect(res.value).toEqual({
        users: [
          { id: 1, name: "Alice" },
          { id: 2, name: "Bob" },
        ],
      });
    }
  });

  it("recovers valid rows from truncated TAUT output (including open code fence)", () => {
    const truncated = "```taut\n@users[id name]\n1 Alice\n2 Bob\n3 Car";
    const res = parseModelOutput<{ users: Array<{ id: number; name: string }> }>(truncated);

    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.format).toBe("taut");
      expect(res.truncated).toBe(true);
      expect(res.value.users).toEqual([
        { id: 1, name: "Alice" },
        { id: 2, name: "Bob" },
      ]);
    }
  });

  it("falls back transparently to JSON when model ignores TAUT format", () => {
    const jsonOutput = '```json\n{"ok":true,"items":[1,2,3]}\n```';
    const res = parseModelOutput<{ ok: boolean; items: number[] }>(jsonOutput);

    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.format).toBe("json");
      expect(res.truncated).toBe(false);
      expect(res.value).toEqual({ ok: true, items: [1, 2, 3] });
    }
  });

  it("extracts embedded fenced blocks when extractFencedBlock is enabled", () => {
    const prose = "Here is the extracted data:\n```taut\nstatus ready\ncount 3\n@.\n```\nDone.";
    expect(stripCodeFence(prose, true)).toBe("status ready\ncount 3\n@.\n");

    const res = parseModelOutput<{ status: string; count: number }>(prose, {
      extractFencedBlock: true,
    });
    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.value).toEqual({ status: "ready", count: 3 });
    }
  });

  it("returns ok=false on empty or unparseable input without throwing", () => {
    const empty = parseModelOutput("   ");
    expect(empty.ok).toBe(false);

    const broken = parseModelOutput("not valid [unclosed", {
      allowRecovery: false,
      allowJsonFallback: false,
    });
    expect(broken.ok).toBe(false);

    const deepNested = `@= ${"[".repeat(2000)}${"]".repeat(2000)}`;
    const deepRes = parseModelOutput(deepNested);
    expect(deepRes.ok).toBe(false);
  });
});
