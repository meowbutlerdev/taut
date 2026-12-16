import {
  applyPatch,
  parse,
  parseCore,
  recover,
  stringify,
  type JsonValue,
} from "@taut-format/core";
import {
  compileSchemaToGbnf,
  validateGbnf,
  type JsonSchema,
} from "@taut-format/schema-gbnf";
import { compressToolResult, stripCodeFence, utf8Bytes } from "./middleware.js";
import {
  JSON_RPC_ERROR,
  JsonRpcError,
  type McpToolCallResult,
  type McpToolDefinition,
} from "./protocol.js";

export const DEFAULT_MAX_INPUT_BYTES = 10 * 1024 * 1024; // 10 MiB

export interface ToolExecutionOptions {
  readonly maxInputBytes?: number;
}

export const MCP_TOOLS: readonly McpToolDefinition[] = [
  {
    name: "taut_compress_context",
    description:
      "Adaptively compresses JSON into Canonical TAUT v1.1 if and only if the Savings Guard confirms token (and optional byte) savings over minified JSON; otherwise preserves minified JSON.",
    inputSchema: {
      type: "object",
      properties: {
        json: {
          description: "JSON string or JSON value to compress.",
        },
        minBytes: {
          type: "number",
          description: "Minimum JSON byte length before attempting TAUT compression (default: 256).",
        },
        minSavingsPct: {
          type: "number",
          description: "Minimum estimated token savings % required to emit TAUT (default: 5).",
        },
        requireByteSavings: {
          type: "boolean",
          description: "Also require UTF-8 byte length to decrease (default: true).",
        },
        intern: {
          type: "boolean",
          description: "Enable $hash string interning (default: true).",
        },
      },
      required: ["json"],
      additionalProperties: false,
    },
  },
  {
    name: "taut_encode",
    description:
      "Losslessly encodes JSON or JSONL (NDJSON) into Canonical TAUT v1.1.",
    inputSchema: {
      type: "object",
      properties: {
        json: {
          description: "JSON string, JSONL string (when fromJsonl=true), or JSON value.",
        },
        intern: {
          type: "boolean",
          description: "Enable $hash string interning (default: true).",
        },
        fromJsonl: {
          type: "boolean",
          description: "Treat string input as newline-delimited JSONL/NDJSON (default: false).",
        },
        rootKey: {
          type: "string",
          description: "Optional root object key to wrap a JSONL array (e.g. 'rows').",
        },
      },
      required: ["json"],
      additionalProperties: false,
    },
  },
  {
    name: "taut_decode",
    description:
      "Losslessly decodes a TAUT v1.1 document back into JSON.",
    inputSchema: {
      type: "object",
      properties: {
        taut: {
          type: "string",
          description: "TAUT document text to decode.",
        },
        pretty: {
          type: "boolean",
          description: "Pretty-print output JSON with 2-space indentation (default: false).",
        },
        layer2: {
          type: "boolean",
          description: "Parse Layer 2 envelopes/blobs and return { data, meta, truncated } (default: false).",
        },
        stripCodeFence: {
          type: "boolean",
          description: "Strip an outer Markdown ```taut code fence before parsing (default: false).",
        },
      },
      required: ["taut"],
      additionalProperties: false,
    },
  },
  {
    name: "taut_recover",
    description:
      "Recovers valid partial data from a potentially truncated TAUT stream without heuristic guessing.",
    inputSchema: {
      type: "object",
      properties: {
        taut: {
          type: "string",
          description: "Complete or truncated TAUT text.",
        },
        stripCodeFence: {
          type: "boolean",
          description: "Strip an outer Markdown code fence before recovery (default: false).",
        },
      },
      required: ["taut"],
      additionalProperties: false,
    },
  },
  {
    name: "taut_patch",
    description:
      "Applies a TAUT %mode patch document onto a base JSON document and returns the updated JSON.",
    inputSchema: {
      type: "object",
      properties: {
        baseJson: {
          description: "Base JSON string or JSON value.",
        },
        patchTaut: {
          type: "string",
          description: "TAUT %mode patch document text.",
        },
        asTaut: {
          type: "boolean",
          description: "Return patched result encoded as Canonical TAUT instead of JSON (default: false).",
        },
      },
      required: ["baseJson", "patchTaut"],
      additionalProperties: false,
    },
  },
  {
    name: "taut_validate",
    description:
      "Validates a TAUT v1.1 document strictly against Core or Layer 2 specification rules.",
    inputSchema: {
      type: "object",
      properties: {
        taut: {
          type: "string",
          description: "TAUT document text to validate.",
        },
        layer2: {
          type: "boolean",
          description: "Allow Layer 2 envelopes/blobs (default: false).",
        },
      },
      required: ["taut"],
      additionalProperties: false,
    },
  },
  {
    name: "taut_schema_to_gbnf",
    description:
      "Compiles a JSON Schema (Draft 2020-12 / Draft-07) into a dedicated TAUT v1.1 GBNF grammar for constrained decoding (llama.cpp, xgrammar, Outlines).",
    inputSchema: {
      type: "object",
      properties: {
        schema: {
          description: "JSON Schema object or JSON string.",
        },
        stringStyle: {
          type: "string",
          enum: ["quoted", "bare-or-quoted"],
          description: "String literal grammar style (default: 'quoted').",
        },
        allowMultiline: {
          type: "boolean",
          description: "Allow TAUT '|' multiline string blocks on KV lines (default: false).",
        },
        useCurlyQuantifiers: {
          type: "boolean",
          description: "Emit {m,n} repetition syntax instead of expanded sequences (default: false).",
        },
      },
      required: ["schema"],
      additionalProperties: false,
    },
  },
];

function checkSize(text: string, maxInputBytes: number, fieldName: string): void {
  const bytes = utf8Bytes(text);
  if (bytes > maxInputBytes) {
    throw new JsonRpcError(
      JSON_RPC_ERROR.INVALID_PARAMS,
      `Input "${fieldName}" exceeds maxInputBytes limit (${bytes} > ${maxInputBytes}).`,
    );
  }
}

function parseJsonlInput(input: string): JsonValue[] {
  const rows: JsonValue[] = [];
  const lines = input.split(/\r?\n/);
  for (let i = 0; i < lines.length; i += 1) {
    const trimmed = lines[i]!.trim();
    if (trimmed.length === 0) continue;
    try {
      rows.push(JSON.parse(trimmed) as JsonValue);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      throw new JsonRpcError(
        JSON_RPC_ERROR.INVALID_PARAMS,
        `Invalid JSON on JSONL line ${i + 1}: ${msg}`,
      );
    }
  }
  return rows;
}

function resolveJsonInput(
  raw: unknown,
  fieldName: string,
  maxInputBytes: number,
  fromJsonl = false,
): JsonValue {
  if (raw === undefined) {
    throw new JsonRpcError(
      JSON_RPC_ERROR.INVALID_PARAMS,
      `Missing required parameter "${fieldName}".`,
    );
  }
  if (typeof raw === "string") {
    checkSize(raw, maxInputBytes, fieldName);
    if (fromJsonl) {
      return parseJsonlInput(raw);
    }
    try {
      return JSON.parse(raw) as JsonValue;
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      throw new JsonRpcError(
        JSON_RPC_ERROR.INVALID_PARAMS,
        `Invalid JSON in "${fieldName}": ${msg}`,
      );
    }
  }
  if (fromJsonl) {
    throw new JsonRpcError(
      JSON_RPC_ERROR.INVALID_PARAMS,
      `Parameter "${fieldName}" must be a string when fromJsonl is true.`,
    );
  }
  const serialized = JSON.stringify(raw);
  if (serialized === undefined) {
    throw new JsonRpcError(
      JSON_RPC_ERROR.INVALID_PARAMS,
      `Parameter "${fieldName}" is not valid JSON.`,
    );
  }
  checkSize(serialized, maxInputBytes, fieldName);
  return raw as JsonValue;
}

function requireString(
  args: Record<string, unknown>,
  fieldName: string,
  maxInputBytes: number,
): string {
  const val = args[fieldName];
  if (typeof val !== "string") {
    throw new JsonRpcError(
      JSON_RPC_ERROR.INVALID_PARAMS,
      `Parameter "${fieldName}" must be a string.`,
    );
  }
  checkSize(val, maxInputBytes, fieldName);
  return val;
}

function okText(text: string): McpToolCallResult {
  return { content: [{ type: "text", text }] };
}

function errText(message: string): McpToolCallResult {
  return { content: [{ type: "text", text: message }], isError: true };
}

export function executeTool(
  name: string,
  rawArgs: Record<string, unknown> | undefined,
  options?: ToolExecutionOptions,
): McpToolCallResult {
  const args = rawArgs ?? {};
  const maxInputBytes = options?.maxInputBytes ?? DEFAULT_MAX_INPUT_BYTES;

  switch (name) {
    case "taut_compress_context": {
      const value = resolveJsonInput(args.json, "json", maxInputBytes, false);
      const res = compressToolResult(value, {
        ...(typeof args.minBytes === "number" ? { minBytes: args.minBytes } : {}),
        ...(typeof args.minSavingsPct === "number" ? { minSavingsPct: args.minSavingsPct } : {}),
        ...(typeof args.requireByteSavings === "boolean"
          ? { requireByteSavings: args.requireByteSavings }
          : {}),
        ...(typeof args.intern === "boolean" ? { intern: args.intern } : {}),
      });
      return okText(
        JSON.stringify({
          format: res.format,
          content: res.text,
          stats: res.stats,
        }),
      );
    }

    case "taut_encode": {
      const fromJsonl = args.fromJsonl === true;
      let value = resolveJsonInput(args.json, "json", maxInputBytes, fromJsonl);
      if (typeof args.rootKey === "string" && args.rootKey.length > 0) {
        value = { [args.rootKey]: value };
      }
      const intern = typeof args.intern === "boolean" ? args.intern : true;
      return okText(stringify(value, { intern }));
    }

    case "taut_decode": {
      let taut = requireString(args, "taut", maxInputBytes);
      if (args.stripCodeFence === true) {
        taut = stripCodeFence(taut);
      }
      const pretty = args.pretty === true;
      const layer2 = args.layer2 === true;
      try {
        const decoded = layer2 ? parse(taut) : parseCore(taut);
        return okText(JSON.stringify(decoded, null, pretty ? 2 : undefined));
      } catch (err) {
        return errText(err instanceof Error ? err.message : String(err));
      }
    }

    case "taut_recover": {
      let taut = requireString(args, "taut", maxInputBytes);
      if (args.stripCodeFence === true) {
        taut = stripCodeFence(taut);
      }
      const recovered = recover(taut);
      return okText(
        JSON.stringify({
          value: recovered.value,
          meta: recovered.meta,
          truncated: recovered.truncated,
          truncatedAt: recovered.truncatedAt,
          activeSection: recovered.activeSection,
          error: recovered.error ? recovered.error.message : null,
        }),
      );
    }

    case "taut_patch": {
      const base = resolveJsonInput(args.baseJson, "baseJson", maxInputBytes, false);
      const patchTaut = requireString(args, "patchTaut", maxInputBytes);
      const asTaut = args.asTaut === true;
      try {
        const patched = applyPatch(base, patchTaut);
        return okText(asTaut ? stringify(patched) : JSON.stringify(patched));
      } catch (err) {
        return errText(err instanceof Error ? err.message : String(err));
      }
    }

    case "taut_validate": {
      const taut = requireString(args, "taut", maxInputBytes);
      const layer2 = args.layer2 === true;
      try {
        if (layer2) {
          const parsed = parse(taut);
          return okText(
            JSON.stringify({
              valid: !parsed.truncated,
              mode: "layer2",
              truncated: parsed.truncated,
              meta: parsed.meta,
            }),
          );
        }
        parseCore(taut);
        return okText(JSON.stringify({ valid: true, mode: "core" }));
      } catch (err) {
        return okText(
          JSON.stringify({
            valid: false,
            mode: layer2 ? "layer2" : "core",
            error: err instanceof Error ? err.message : String(err),
          }),
        );
      }
    }

    case "taut_schema_to_gbnf": {
      const schemaVal = resolveJsonInput(args.schema, "schema", maxInputBytes, false);
      if (schemaVal === null || typeof schemaVal !== "object" || Array.isArray(schemaVal)) {
        throw new JsonRpcError(
          JSON_RPC_ERROR.INVALID_PARAMS,
          'Parameter "schema" must be a JSON Schema object.',
        );
      }
      const compiled = compileSchemaToGbnf(schemaVal as JsonSchema, {
        ...(args.stringStyle === "bare-or-quoted" || args.stringStyle === "quoted"
          ? { stringStyle: args.stringStyle }
          : {}),
        ...(typeof args.allowMultiline === "boolean"
          ? { allowMultiline: args.allowMultiline }
          : {}),
        ...(typeof args.useCurlyQuantifiers === "boolean"
          ? { useCurlyQuantifiers: args.useCurlyQuantifiers }
          : {}),
      });
      const validation = validateGbnf(compiled.grammar);
      return okText(
        JSON.stringify({
          grammar: compiled.grammar,
          stats: compiled.stats,
          validation,
        }),
      );
    }

    default:
      throw new JsonRpcError(JSON_RPC_ERROR.METHOD_NOT_FOUND, `Unknown tool: "${name}"`);
  }
}
