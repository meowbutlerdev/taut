import { parseCore } from "@taut-format/core";
import { describe, expect, it } from "vitest";
import {
  TAUT_COMPACT_READ_GUIDE,
  TAUT_INLINE_READ_HINT,
  toPromptContext,
  wrapToolExecute,
} from "../src/index.js";

describe("toPromptContext & wrapToolExecute", () => {
  it("falls back to JSON without TAUT hint when payload is below minBytes", () => {
    const tiny = { status: "ok", count: 2 };
    const ctx = toPromptContext(tiny, {
      minBytes: 256,
      formatHint: "inline",
      tagName: "result",
    });

    expect(ctx.format).toBe("json");
    expect(ctx.stats.reason).toBe("below_min_bytes");
    expect(ctx.prompt).not.toContain(TAUT_INLINE_READ_HINT);
    expect(ctx.prompt).toBe(`<result format="json">\n${JSON.stringify(tiny)}\n</result>`);
  });

  it("compresses tabular context to TAUT with inline or full guide hint and XML tag", () => {
    const rows = {
      orders: Array.from({ length: 15 }, (_, i) => ({
        id: i + 100,
        customer: `Customer_${i + 1}`,
        status: i % 2 === 0 ? "shipped" : "pending",
        total: (i + 1) * 19.5,
      })),
    };

    const inlineCtx = toPromptContext(rows, {
      minBytes: 128,
      minSavingsPct: 10,
      formatHint: "inline",
      tagName: "orders_data",
    });

    expect(inlineCtx.format).toBe("taut");
    expect(inlineCtx.stats.reason).toBe("compressed");
    expect(inlineCtx.stats.tokenSavingsPct).toBeGreaterThanOrEqual(10);
    expect(parseCore(inlineCtx.text)).toEqual(rows);
    expect(inlineCtx.prompt).toContain('<orders_data format="taut">');
    expect(inlineCtx.prompt).toContain(TAUT_INLINE_READ_HINT);

    const guideCtx = toPromptContext(rows, {
      minBytes: 128,
      minSavingsPct: 10,
      formatHint: "guide",
    });
    expect(guideCtx.prompt).toContain(TAUT_COMPACT_READ_GUIDE);
  });

  it("wrapToolExecute compresses large returned objects and leaves primitives untouched", async () => {
    const dataset = {
      items: Array.from({ length: 12 }, (_, i) => ({
        sku: `SKU-${i}`,
        warehouse: "SEOUL-01",
        qty: i * 5,
        inStock: true,
      })),
    };

    const wrapped = wrapToolExecute(
      async (mode: "large" | "tiny" | "string") => {
        if (mode === "string") return "already plain text";
        if (mode === "tiny") return { ok: true };
        return dataset;
      },
      { minBytes: 128, minSavingsPct: 10 },
    );

    const largeOut = await wrapped("large");
    expect(typeof largeOut).toBe("string");
    expect(parseCore(largeOut as string)).toEqual(dataset);

    expect(await wrapped("tiny")).toEqual({ ok: true });
    expect(await wrapped("string")).toBe("already plain text");
  });
});
