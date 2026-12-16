import type { JsonValue } from "@taut-format/core";
import { toPromptContext, type PromptContextOptions } from "./context.js";

export type WrapToolExecuteOptions = PromptContextOptions;

/**
 * Wraps any LLM tool `execute` handler (Vercel AI SDK, OpenAI, Anthropic, Gemini, custom)
 * so returned objects/arrays are transparently compressed to TAUT when the Savings Guard
 * confirms token savings; small or non-compressible payloads pass through unchanged.
 */
export function wrapToolExecute<TArgs, TResult>(
  execute: (args: TArgs) => Promise<TResult> | TResult,
  options?: WrapToolExecuteOptions,
): (args: TArgs) => Promise<TResult | string> {
  return async (args: TArgs): Promise<TResult | string> => {
    const result = await execute(args);

    if (result === null || typeof result !== "object") {
      return result;
    }

    try {
      // Ensure JSON-serializability before compression
      const normalized = JSON.parse(JSON.stringify(result)) as JsonValue;
      const compressed = toPromptContext(normalized, options);
      if (compressed.format === "taut") {
        return compressed.prompt;
      }
      return result;
    } catch {
      return result;
    }
  };
}
