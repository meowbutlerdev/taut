import {
  TautStreamParser,
  type ParseOptions,
  type StreamRecord,
  type TautValue,
} from "@taut-format/core";

export type TautStreamEvent =
  | {
      readonly type: "record";
      readonly section: string | null;
      readonly kind: StreamRecord["kind"];
      readonly value: TautValue;
    }
  | {
      readonly type: "complete";
      readonly value: TautValue | null;
    }
  | {
      readonly type: "truncated";
      readonly value: TautValue | null;
      readonly truncatedAt: number | null;
      readonly activeSection: string | null;
      readonly error: string | null;
    };

export interface DecodeTautStreamOptions extends ParseOptions {
  /**
   * When `false`, discards raw lines after emitting `record` events for O(1) memory streaming.
   * Defaults to `true` so final `complete` / `truncated` events include the full parsed value.
   */
  readonly retainBuffer?: boolean;
}

/**
 * Incrementally decodes an AsyncIterable of LLM text chunks (e.g. Vercel AI SDK `textStream`,
 * OpenAI/Anthropic/Gemini streaming deltas) into typed TAUT record and completion events.
 */
export async function* decodeTautStream(
  chunks: AsyncIterable<string> | Iterable<string>,
  options?: DecodeTautStreamOptions,
): AsyncGenerator<TautStreamEvent, void, void> {
  const queue: TautStreamEvent[] = [];

  const parser = new TautStreamParser({
    ...options,
    retainBuffer: options?.retainBuffer !== false,
    onRecord(rec) {
      queue.push({
        type: "record",
        section: rec.section,
        kind: rec.kind,
        value: rec.value,
      });
    },
  });

  for await (const chunk of chunks) {
    if (chunk.length === 0) continue;
    parser.push(chunk);
    while (queue.length > 0) {
      yield queue.shift()!;
    }
  }

  const final = parser.finish();
  while (queue.length > 0) {
    yield queue.shift()!;
  }

  if (final.truncated || final.error !== null) {
    yield {
      type: "truncated",
      value: final.value,
      truncatedAt: final.truncatedAt,
      activeSection: final.activeSection,
      error: final.error ? final.error.message : null,
    };
  } else {
    yield {
      type: "complete",
      value: final.value,
    };
  }
}
