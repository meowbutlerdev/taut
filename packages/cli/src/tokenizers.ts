import { createRequire } from "node:module";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { estimateTokens } from "./stats.js";

export interface TokenizerAdapter {
  readonly id: string;
  readonly mode: "estimate" | "exact";
  readonly note: string;
  count(text: string): number;
}

export const SUPPORTED_TOKENIZERS = [
  "estimate",
  "o200k",
  "cl100k",
  "p50k",
  "r50k",
  "llama3",
  "mistral",
] as const;

export type SupportedTokenizerName = (typeof SUPPORTED_TOKENIZERS)[number];

export class UnknownTokenizerError extends Error {
  constructor(name: string) {
    super(
      `Unknown tokenizer "${name}". Supported tokenizers: ${SUPPORTED_TOKENIZERS.join(", ")}.`,
    );
    this.name = "UnknownTokenizerError";
  }
}

export class MissingTokenizerPackageError extends Error {
  readonly packageName: string;

  constructor(tokenizerId: string, packageName: string) {
    super(
      `Optional tokenizer package "${packageName}" required for --tokenizer ${tokenizerId} is not installed. Install it with: npm install ${packageName} (or use --tokenizer estimate).`,
    );
    this.name = "MissingTokenizerPackageError";
    this.packageName = packageName;
  }
}

export type ModuleLoader = (specifier: string) => Promise<Record<string, unknown>>;

export interface ResolveTokenizerOptions {
  readonly loadModule?: ModuleLoader;
}

interface TokenizerSpec {
  readonly id: string;
  readonly packageName: string;
  readonly specifier: string;
  readonly note: string;
  readonly extractEncoder: (mod: Record<string, unknown>) => ((text: string) => number) | null;
}

function extractFunctionEncoder(
  mod: Record<string, unknown>,
): ((text: string) => number) | null {
  const direct = mod.encode;
  if (typeof direct === "function") {
    return (text: string) => {
      const result = (direct as (input: string) => unknown)(text);
      return Array.isArray(result) ? result.length : 0;
    };
  }
  const def = mod.default;
  if (typeof def === "object" && def !== null) {
    const defEncode = (def as Record<string, unknown>).encode;
    if (typeof defEncode === "function") {
      return (text: string) => {
        const result = (defEncode as (input: string) => unknown)(text);
        return Array.isArray(result) ? result.length : 0;
      };
    }
  }
  return null;
}

const OPTIONAL_TOKENIZER_SPECS: Readonly<Record<string, TokenizerSpec>> = {
  o200k: {
    id: "o200k_base",
    packageName: "gpt-tokenizer",
    specifier: "gpt-tokenizer/encoding/o200k_base",
    note: "Exact o200k_base BPE via gpt-tokenizer",
    extractEncoder: extractFunctionEncoder,
  },
  o200k_base: {
    id: "o200k_base",
    packageName: "gpt-tokenizer",
    specifier: "gpt-tokenizer/encoding/o200k_base",
    note: "Exact o200k_base BPE via gpt-tokenizer",
    extractEncoder: extractFunctionEncoder,
  },
  cl100k: {
    id: "cl100k_base",
    packageName: "gpt-tokenizer",
    specifier: "gpt-tokenizer/encoding/cl100k_base",
    note: "Exact cl100k_base BPE via gpt-tokenizer",
    extractEncoder: extractFunctionEncoder,
  },
  cl100k_base: {
    id: "cl100k_base",
    packageName: "gpt-tokenizer",
    specifier: "gpt-tokenizer/encoding/cl100k_base",
    note: "Exact cl100k_base BPE via gpt-tokenizer",
    extractEncoder: extractFunctionEncoder,
  },
  p50k: {
    id: "p50k_base",
    packageName: "gpt-tokenizer",
    specifier: "gpt-tokenizer/encoding/p50k_base",
    note: "Exact p50k_base BPE via gpt-tokenizer",
    extractEncoder: extractFunctionEncoder,
  },
  p50k_base: {
    id: "p50k_base",
    packageName: "gpt-tokenizer",
    specifier: "gpt-tokenizer/encoding/p50k_base",
    note: "Exact p50k_base BPE via gpt-tokenizer",
    extractEncoder: extractFunctionEncoder,
  },
  r50k: {
    id: "r50k_base",
    packageName: "gpt-tokenizer",
    specifier: "gpt-tokenizer/encoding/r50k_base",
    note: "Exact r50k_base BPE via gpt-tokenizer",
    extractEncoder: extractFunctionEncoder,
  },
  r50k_base: {
    id: "r50k_base",
    packageName: "gpt-tokenizer",
    specifier: "gpt-tokenizer/encoding/r50k_base",
    note: "Exact r50k_base BPE via gpt-tokenizer",
    extractEncoder: extractFunctionEncoder,
  },
  llama3: {
    id: "llama3",
    packageName: "llama3-tokenizer-js",
    specifier: "llama3-tokenizer-js",
    note: "Exact Meta Llama 3 128k BPE via llama3-tokenizer-js",
    extractEncoder: extractFunctionEncoder,
  },
  mistral: {
    id: "mistral",
    packageName: "mistral-tokenizer-js",
    specifier: "mistral-tokenizer-js",
    note: "Exact Mistral SentencePiece BPE via mistral-tokenizer-js",
    extractEncoder: extractFunctionEncoder,
  },
};

export const ESTIMATE_TOKENIZER: TokenizerAdapter = {
  id: "estimate",
  mode: "estimate",
  note: "Zero-dependency o200k_base-calibrated BPE estimate",
  count: estimateTokens,
};

async function defaultLoadModule(specifier: string): Promise<Record<string, unknown>> {
  try {
    return (await import(specifier)) as Record<string, unknown>;
  } catch {
    // Fallback: resolve from the user's current working directory node_modules
    // so globally installed @taut-format/cli can use project-local tokenizer packages.
    const cwdRequire = createRequire(join(process.cwd(), "package.json"));
    const resolvedPath = cwdRequire.resolve(specifier);
    return (await import(pathToFileURL(resolvedPath).href)) as Record<string, unknown>;
  }
}

export async function resolveTokenizer(
  name = "estimate",
  options?: ResolveTokenizerOptions,
): Promise<TokenizerAdapter> {
  const normalized = name.trim().toLowerCase();
  if (normalized === "" || normalized === "estimate" || normalized === "o200k-estimate") {
    return ESTIMATE_TOKENIZER;
  }

  const spec = OPTIONAL_TOKENIZER_SPECS[normalized];
  if (!spec) {
    throw new UnknownTokenizerError(name);
  }

  const loader = options?.loadModule ?? defaultLoadModule;
  let mod: Record<string, unknown>;
  try {
    mod = await loader(spec.specifier);
  } catch {
    throw new MissingTokenizerPackageError(spec.id, spec.packageName);
  }

  const encoder = spec.extractEncoder(mod);
  if (!encoder) {
    throw new Error(
      `Loaded tokenizer package "${spec.packageName}" but could not find an encode() export.`,
    );
  }

  return {
    id: spec.id,
    mode: "exact",
    note: spec.note,
    count: encoder,
  };
}
