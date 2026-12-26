import { describe, expect, it } from "vitest";
import { parseCore, recover, TautError, TautStreamParser } from "../src/index.js";

describe("TAUT v1.0 Streaming & Deterministic Truncation Recovery", () => {
  it("recovers incrementally across arbitrary chunk boundaries and detects @. completion", () => {
    const fullDoc = [
      "%v 1",
      "%count users=3",
      "$a9f2 \"engineering/platform\"",
      "@users[id!:i name:s dept:s]",
      "1 Alice $a9f2",
      "2 Bob $a9f2",
      "3 Carol $a9f2",
      "@.",
      "",
    ].join("\n");

    const stream = new TautStreamParser();

    // Feed up to row 2 (newline boundary, no @. yet)
    const cut1 = fullDoc.indexOf("3 Carol");
    stream.push(fullDoc.slice(0, cut1));
    const snap1 = stream.snapshot();
    expect(snap1.error).toBeNull();
    expect(snap1.truncated).toBe(true);
    expect(snap1.value).toStrictEqual({
      users: [
        { id: 1, name: "Alice", dept: "engineering/platform" },
        { id: 2, name: "Bob", dept: "engineering/platform" },
      ],
    });

    // Feed partial row 3
    const cut2 = cut1 + 5;
    stream.push(fullDoc.slice(cut1, cut2));
    const snap2 = stream.snapshot();
    expect(snap2.error).toBeNull();
    expect(snap2.truncated).toBe(true);
    expect(snap2.value).toStrictEqual({
      users: [
        { id: 1, name: "Alice", dept: "engineering/platform" },
        { id: 2, name: "Bob", dept: "engineering/platform" },
      ],
    });

    // Feed remainder including @.
    stream.push(fullDoc.slice(cut2));
    const finalRes = stream.finish();
    expect(finalRes.error).toBeNull();
    expect(finalRes.truncated).toBe(false);
    expect(finalRes.value).toStrictEqual({
      users: [
        { id: 1, name: "Alice", dept: "engineering/platform" },
        { id: 2, name: "Bob", dept: "engineering/platform" },
        { id: 3, name: "Carol", dept: "engineering/platform" },
      ],
    });
  });

  it("never confuses newline-aligned cutoff with clean termination", () => {
    const res = recover("@http.tls\nenabled true\n");
    expect(res.error).toBeNull();
    expect(res.truncated).toBe(true);
    expect(res.activeSection).toBe("http.tls");
    expect(res.value).toStrictEqual({ http: { tls: { enabled: true } } });
  });

  it("streams v1.1 hybrid table rows across [.] and [+] transitions", () => {
    const hybridDoc = [
      "%v 1.1",
      "@events[id type public]",
      "1 PushEvent true",
      "@events[].actor",
      "login alice",
      "@events[.]",
      "note |",
      "|first line",
      "|second line",
      "@events[+]",
      "2 WatchEvent false",
      "3 ForkEvent true",
      "@.",
      "",
    ].join("\n");

    const rows: unknown[] = [];
    const stream = new TautStreamParser({
      onRecord: (rec) => {
        if (rec.kind === "row") rows.push(rec.value);
      },
    });

    stream.push(hybridDoc);
    const finalRes = stream.finish();
    expect(finalRes.error).toBeNull();
    expect(finalRes.truncated).toBe(false);
    expect(rows).toStrictEqual([
      { id: 1, type: "PushEvent", public: true },
      { id: 2, type: "WatchEvent", public: false },
      { id: 3, type: "ForkEvent", public: true },
    ]);
    expect(finalRes.value).toStrictEqual({
      events: [
        {
          id: 1,
          type: "PushEvent",
          public: true,
          actor: { login: "alice" },
          note: "first line\nsecond line",
        },
        { id: 2, type: "WatchEvent", public: false },
        { id: 3, type: "ForkEvent", public: true },
      ],
    });
  });

  it("rejects excessive inline nesting depth with MAX_DEPTH_EXCEEDED instead of RangeError", () => {
    const deepArr = `@= ${"[".repeat(2000)}${"]".repeat(2000)}`;
    try {
      parseCore(deepArr);
      expect.unreachable("Expected MAX_DEPTH_EXCEEDED");
    } catch (err) {
      expect(err).toBeInstanceOf(TautError);
      expect((err as TautError).code).toBe("MAX_DEPTH_EXCEEDED");
    }

    const deepObj = `@= ${"{a ".repeat(2000)}1${"}".repeat(2000)}`;
    try {
      parseCore(deepObj);
      expect.unreachable("Expected MAX_DEPTH_EXCEEDED");
    } catch (err) {
      expect(err).toBeInstanceOf(TautError);
      expect((err as TautError).code).toBe("MAX_DEPTH_EXCEEDED");
    }
  });

  it("streams cursor-nested tables and Layer 2 blob rows cleanly via onRecord", () => {
    const nestedDoc = [
      "@orders[id!:i]",
      "101",
      "@orders[].items[sku:s qty:i]",
      "A1 2",
      "B2 5",
      "@.",
      "",
    ].join("\n");

    for (const retainBuffer of [true, false]) {
      const emitted: Array<{ section: string | null; value: unknown }> = [];
      const stream = new TautStreamParser({
        retainBuffer,
        onRecord: (rec) => {
          if (rec.kind === "row") emitted.push({ section: rec.section, value: rec.value });
        },
      });
      stream.push(nestedDoc);
      const res = stream.finish();
      expect(res.error).toBeNull();
      expect(res.truncated).toBe(false);
      expect(emitted).toStrictEqual([
        { section: "orders", value: { id: 101 } },
        { section: "orders[].items", value: { sku: "A1", qty: 2 } },
        { section: "orders[].items", value: { sku: "B2", qty: 5 } },
      ]);
      if (retainBuffer) {
        expect(res.value).toStrictEqual({
          orders: [
            {
              id: 101,
              items: [
                { sku: "A1", qty: 2 },
                { sku: "B2", qty: 5 },
              ],
            },
          ],
        });
      }
    }

    const blobDoc = ["@files[id:i ref]", "1 &sha256:abc123", "@.", ""].join("\n");
    const blobRows: unknown[] = [];
    const blobStream = new TautStreamParser({
      onRecord: (rec) => {
        if (rec.kind === "row") blobRows.push(rec.value);
      },
    });
    blobStream.push(blobDoc);
    const blobRes = blobStream.finish();
    expect(blobRes.error).toBeNull();
    expect(blobRows).toStrictEqual([
      {
        id: 1,
        ref: { kind: "blob_ref", scheme: "sha256", id: "abc123", params: {} },
      },
    ]);
  });
});
