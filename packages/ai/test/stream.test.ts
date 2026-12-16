import { describe, expect, it } from "vitest";
import { decodeTautStream, type TautStreamEvent } from "../src/index.js";

async function* toAsyncChunks(chunks: readonly string[]): AsyncGenerator<string> {
  for (const chunk of chunks) {
    yield chunk;
  }
}

describe("decodeTautStream", () => {
  it("emits incremental table rows as chunks arrive and finishes with complete event", async () => {
    const stream = toAsyncChunks([
      "@users[id name]\n1 Ali",
      "ce\n2 Bob\n",
      "3 Carol\n@.\n",
    ]);

    const events: TautStreamEvent[] = [];
    for await (const event of decodeTautStream(stream)) {
      events.push(event);
    }

    const records = events.filter((e) => e.type === "record");
    expect(records).toHaveLength(3);
    expect(records.map((r) => r.value)).toEqual([
      { id: 1, name: "Alice" },
      { id: 2, name: "Bob" },
      { id: 3, name: "Carol" },
    ]);

    const last = events[events.length - 1]!;
    expect(last.type).toBe("complete");
    if (last.type === "complete") {
      expect(last.value).toEqual({
        users: [
          { id: 1, name: "Alice" },
          { id: 2, name: "Bob" },
          { id: 3, name: "Carol" },
        ],
      });
    }
  });

  it("emits truncated event with recovered partial data when @. EOF is missing", async () => {
    const stream = toAsyncChunks(["@items[id label]\n1 alpha\n2 be"]);

    const events: TautStreamEvent[] = [];
    for await (const event of decodeTautStream(stream)) {
      events.push(event);
    }

    const records = events.filter((e) => e.type === "record");
    expect(records).toHaveLength(1);
    expect(records[0]!.value).toEqual({ id: 1, label: "alpha" });

    const last = events[events.length - 1]!;
    expect(last.type).toBe("truncated");
    if (last.type === "truncated") {
      expect(last.value).toEqual({
        items: [{ id: 1, label: "alpha" }],
      });
    }
  });
});
