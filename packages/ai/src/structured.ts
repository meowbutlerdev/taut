import { recover, type JsonValue, type RecoveryResult, type TautValue } from "@taut-format/core";
import {
  compileSchemaToGbnf,
  validateGbnf,
  type CompiledGbnf,
  type GbnfCompileOptions,
  type GbnfValidationReport,
  type JsonSchema,
} from "@taut-format/schema-gbnf";
import {
  parseModelOutput,
  stripCodeFence,
  type ParseModelOutputOptions,
  type ParseModelOutputResult,
} from "./parser.js";
import { TAUT_COMPACT_WRITE_GUIDE } from "./prompts.js";

export interface StructuredOutputSpecOptions extends GbnfCompileOptions {
  /** Optional custom task instruction prepended ahead of the TAUT writing guide. */
  readonly instruction?: string;
  /** Include the compact JSON Schema summary in `systemPrompt`. Default: true. */
  readonly includeSchemaInPrompt?: boolean;
  /** Default parsing options used by `spec.parse()`. */
  readonly parseOptions?: ParseModelOutputOptions;
}

export interface LlamaCppGrammarParams {
  readonly grammar: string;
}

export interface StructuredOutputSpec<T = JsonValue> {
  readonly schema: JsonSchema;
  readonly compiled: CompiledGbnf;
  readonly gbnf: string;
  readonly validation: GbnfValidationReport;
  readonly systemPrompt: string;
  parse(rawText: string, overrideOptions?: ParseModelOutputOptions): ParseModelOutputResult<T>;
  recover(rawText: string): RecoveryResult<TautValue>;
  toLlamaCppParams(): LlamaCppGrammarParams;
}

/**
 * Compiles a JSON Schema into a reusable TAUT v1.1 Structured Output bundle:
 * dedicated GBNF grammar, static validation report, API system prompt, and bound parser/recovery.
 */
export function createStructuredOutputSpec<T = JsonValue>(
  schema: JsonSchema,
  options?: StructuredOutputSpecOptions,
): StructuredOutputSpec<T> {
  const compiled = compileSchemaToGbnf(schema, options);
  const validation = validateGbnf(compiled.grammar);

  const promptParts: string[] = [];
  if (options?.instruction) {
    promptParts.push(options.instruction.trim());
  }
  promptParts.push(TAUT_COMPACT_WRITE_GUIDE);
  if (options?.includeSchemaInPrompt !== false) {
    promptParts.push(`Target JSON Schema:\n${JSON.stringify(schema)}`);
  }
  const systemPrompt = promptParts.join("\n\n");

  const baseParseOptions = options?.parseOptions;

  return {
    schema,
    compiled,
    gbnf: compiled.grammar,
    validation,
    systemPrompt,
    parse(
      rawText: string,
      overrideOptions?: ParseModelOutputOptions,
    ): ParseModelOutputResult<T> {
      return parseModelOutput<T>(rawText, {
        ...baseParseOptions,
        ...overrideOptions,
      });
    },
    recover(rawText: string): RecoveryResult<TautValue> {
      return recover(stripCodeFence(rawText));
    },
    toLlamaCppParams(): LlamaCppGrammarParams {
      return { grammar: compiled.grammar };
    },
  };
}
