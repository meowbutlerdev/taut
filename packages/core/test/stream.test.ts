import { describe, expect, it } from "vitest";
import { recover, TautStreamParser } from "../src/index.js";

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
});
