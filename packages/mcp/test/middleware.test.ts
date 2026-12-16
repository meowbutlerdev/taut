import { parseCore } from "@taut-format/core";
import { describe, expect, it } from "vitest";
import {
  compressToolResult,
  stripCodeFence,
  wrapMcpTool,
} from "../src/middleware.js";

describe("Savings Guard & MCP compression middleware", () => {
  it("preserves minified JSON when payload is smaller than minBytes", () => {
    const tiny = { ok: true, id: 1 };
    const res = compressToolResult(tiny, { minBytes: 256 });

    expect(res.format).toBe("json");
    expect(res.text).toBe(JSON.stringify(tiny));
    expect(res.stats.reason).toBe("below_min_bytes");
    expect(res.stats.tokenSavingsPct).toBe(0);
  });

  it("compresses tabular payloads to lossless Canonical TAUT when savings exceed threshold", () => {
    const rows = {
      users: Array.from({ length: 20 }, (_, i) => ({
        id: i + 1,
        name: `User_${i + 1}`,
        role: i % 2 === 0 ? "engineer" : "reviewer",
        active: i % 3 !== 0,
      })),
    };

    const res = compressToolResult(rows, { minBytes: 128, minSavingsPct: 10 });

    expect(res.format).toBe("taut");
    expect(res.stats.reason).toBe("compressed");
    expect(res.stats.tokenSavingsPct).toBeGreaterThanOrEqual(10);
    expect(res.stats.outputBytes).toBeLessThan(res.stats.jsonBytes);
    expect(parseCore(res.text)).toEqual(rows);
  });

  it("falls back to minified JSON when savings threshold is not met", () => {
    const rows = {
      users: Array.from({ length: 10 }, (_, i) => ({
        id: i + 1,
        name: `U${i}`,
      })),
    };

    const res = compressToolResult(rows, { minBytes: 10, minSavingsPct: 95 });

    expect(res.format).toBe("json");
    expect(res.stats.reason).toBe("below_savings_threshold");
    expect(res.text).toBe(JSON.stringify(rows));
  });

  it("strips Markdown fenced code blocks safely", () => {
    expect(stripCodeFence("```taut\na 1\n@.\n```")).toBe("a 1\n@.\n");
    expect(stripCodeFence("a 1\n@.\n")).toBe("a 1\n@.\n");
  });

  it("wrapMcpTool compresses JSON blocks while passing plain text and errors through", async () => {
    const payload = {
      records: Array.from({ length: 15 }, (_, i) => ({
        id: i + 1,
        status: "completed",
        owner: "platform-team",
        score: i * 10,
      })),
    };

    const handler = wrapMcpTool(
      async (args: { mode: "json" | "text" | "error" }) => {
        if (args.mode === "error") {
          return {
            isError: true,
            content: [{ type: "text" as const, text: JSON.stringify(payload) }],
          };
        }
        if (args.mode === "text") {
          return {
            content: [{ type: "text" as const, text: "plain human status message" }],
          };
        }
        return {
          content: [{ type: "text" as const, text: JSON.stringify(payload) }],
        };
      },
      { minBytes: 128, minSavingsPct: 10 },
    );

    const compressedRes = await handler({ mode: "json" });
    expect(compressedRes.content[0]!.text.endsWith("@.\n")).toBe(true);
    expect(parseCore(compressedRes.content[0]!.text)).toEqual(payload);

    const plainRes = await handler({ mode: "text" });
    expect(plainRes.content[0]!.text).toBe("plain human status message");

    const errorRes = await handler({ mode: "error" });
    expect(errorRes.isError).toBe(true);
    expect(errorRes.content[0]!.text).toBe(JSON.stringify(payload));
  });
});
