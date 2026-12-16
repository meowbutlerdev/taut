import { readFileSync } from "node:fs";
import { readFile as fsReadFile, writeFile as fsWriteFile } from "node:fs/promises";
import { parseArgs } from "node:util";
import {
  applyPatch,
  format as formatTaut,
  parse as parseTaut,
  parseCore,
  recover as recoverTaut,
  stringify as stringifyTaut,
  TautError,
  type JsonValue,
} from "@taut-format/core";
import {
  compileSchemaToGbnf,
  validateGbnf,
  type JsonSchema,
} from "@taut-format/schema-gbnf";
import { parseJsonl } from "./jsonl.js";
import { computeStats, formatStatsTable } from "./stats.js";
import {
  resolveTokenizer,
  SUPPORTED_TOKENIZERS,
  UnknownTokenizerError,
  type TokenizerAdapter,
} from "./tokenizers.js";

export interface CliIO {
  readStdin(): Promise<string>;
  readFile(path: string): Promise<string>;
  writeFile(path: string, content: string): Promise<void>;
  writeStdout(text: string): void;
  writeStderr(text: string): void;
  resolveTokenizer?(name: string): Promise<TokenizerAdapter>;
}

const DEFAULT_IO: CliIO = {
  async readStdin(): Promise<string> {
    const chunks: Buffer[] = [];
    for await (const chunk of process.stdin) {
      chunks.push(typeof chunk === "string" ? Buffer.from(chunk, "utf8") : (chunk as Buffer));
    }
    return Buffer.concat(chunks).toString("utf8");
  },
  readFile: (path: string) => fsReadFile(path, "utf8"),
  writeFile: (path: string, content: string) => fsWriteFile(path, content, "utf8"),
  writeStdout: (text: string) => {
    process.stdout.write(text);
  },
  writeStderr: (text: string) => {
    process.stderr.write(text);
  },
};

function readPackageVersion(): string {
  try {
    const raw = readFileSync(new URL("../package.json", import.meta.url), "utf8");
    const parsed = JSON.parse(raw) as { version?: unknown };
    return typeof parsed.version === "string" ? parsed.version : "0.0.0";
  } catch {
    return "0.0.0";
  }
}

const CLI_VERSION = readPackageVersion();

const ROOT_HELP = `taut ${CLI_VERSION} (Spec v1.1) — CLI for Token-Aligned Unified Text (.taut)

Usage:
  taut <command> [args] [options]

Commands:
  encode   [file]           Convert JSON or JSONL (--from jsonl) to Canonical TAUT
  decode   [file]           Convert TAUT to JSON
  format   [file]           Canonicalize TAUT input
  validate [file]           Strictly validate TAUT syntax and return CI exit code
  patch    <base> <patch>   Apply a %mode patch TAUT document onto a base document
  recover  [file]           Recover valid records from truncated TAUT (outputs JSON)
  stats    [file]           Compare UTF-8 bytes and tokens (estimate or --tokenizer <name>)
  gbnf     [file]           Compile a JSON Schema into a dedicated TAUT GBNF grammar

Global Options:
  -h, --help                Show help (use "taut <command> --help" for command options)
  -v, --version             Show CLI version

Examples:
  taut encode data.json -o data.taut
  taut encode events.jsonl --from jsonl --root events -o events.taut
  cat data.json | taut encode --no-intern
  taut decode data.taut --pretty
  taut format data.taut --write
  taut validate data.taut
  taut patch base.taut delta.taut -o updated.taut
  taut stats data.json --tokenizer o200k
  taut gbnf schema.json -o schema.gbnf
`;

const COMMAND_HELP: Record<string, string> = {
  encode: `Usage: taut encode [file] [options]

Convert JSON or JSONL/NDJSON (from [file] or stdin) to Canonical TAUT.
Files ending in .jsonl or .ndjson auto-select JSONL mode unless --from is set.

Options:
  --from <format>      Input format: json (default) or jsonl (alias: ndjson)
  --root <key>         Wrap JSONL records under a top-level object key (requires JSONL)
  --no-intern          Disable FNV-1a $hash value interning
  -o, --output <file>  Write output to file instead of stdout
  -h, --help           Show this help message
`,
  decode: `Usage: taut decode [file] [options]

Convert TAUT (from [file] or stdin) to lossless JSON.

Options:
  --pretty             Pretty-print JSON with 2-space indentation
  -o, --output <file>  Write output to file instead of stdout
  -h, --help           Show this help message
`,
  format: `Usage: taut format [file] [options]

Format TAUT (from [file] or stdin) into Canonical Form.

Options:
  --no-intern          Disable FNV-1a $hash value interning
  -w, --write          Overwrite the input file in place (requires [file])
  --check              Exit 0 if input is already canonical, exit 1 otherwise
  -o, --output <file>  Write output to file instead of stdout
  -h, --help           Show this help message
`,
  validate: `Usage: taut validate [file] [options]

Strictly validate TAUT (from [file] or stdin) against Spec v1.1.
Exits 0 if valid, 1 if invalid, 2 on CLI usage errors.

Options:
  --layer2             Allow Layer 2 extensions (%mode patch, type hints, primary keys, blobs)
  -q, --quiet          Suppress stdout output when valid
  --json               Output machine-readable JSON validation result
  -o, --output <file>  Write output to file instead of stdout
  -h, --help           Show this help message
`,
  patch: `Usage: taut patch <base> <patch> [options]

Apply a Layer 2 %mode patch TAUT document non-destructively onto <base> (TAUT or JSON).
Use "-" for either <base> or <patch> (not both) to read from stdin.

Options:
  --no-intern          Disable FNV-1a $hash value interning in TAUT output
  --json               Output patched result as JSON instead of Canonical TAUT
  --pretty             Pretty-print JSON output (implies --json)
  -w, --write          Overwrite <base> in place (requires <base> file path)
  -o, --output <file>  Write output to file instead of stdout
  -h, --help           Show this help message
`,
  recover: `Usage: taut recover [file] [options]

Deterministically recover committed records from truncated TAUT (outputs JSON).

Options:
  --pretty             Pretty-print JSON with 2-space indentation
  -o, --output <file>  Write output to file instead of stdout
  -h, --help           Show this help message
`,
  stats: `Usage: taut stats [file] [options]

Compare UTF-8 bytes and token counts for JSON or TAUT input.
Defaults to the zero-dependency o200k_base-calibrated estimator; pass --tokenizer
to use an optional exact tokenizer package (gpt-tokenizer, llama3-tokenizer-js,
mistral-tokenizer-js).

Options:
  -t, --tokenizer <name>  Tokenizer: ${SUPPORTED_TOKENIZERS.join(" | ")} (default: estimate)
  --json                  Output machine-readable JSON instead of a table
  -o, --output <file>     Write output to file instead of stdout
  -h, --help              Show this help message
`,
  gbnf: `Usage: taut gbnf [file] [options]

Compile a JSON Schema (Draft 2020-12 / Draft-07) into a dedicated TAUT v1.1 GBNF grammar
compatible with llama.cpp, xgrammar, and Outlines.

Options:
  --no-type-hints      Omit :i/:n/:s/:b/:a/:o, ?, and ! hints in table headers
  --allow-envelope     Allow optional %v 1 envelope directives at document top
  --allow-intern       Allow $hash dictionary entries and references
  --allow-multiline    Allow lossless | multiline strings in KV string fields
  --bare-strings       Allow unquoted bare identifiers for free-form strings
  --curly-quantifiers  Emit {m,n} quantifiers instead of explicit expansion
  --no-comments        Omit the generated GBNF header comment
  --json               Output JSON containing grammar, stats, and static validation report
  -o, --output <file>  Write output to file instead of stdout
  -h, --help           Show this help message
`,
};

async function readInput(filePath: string | undefined, io: CliIO): Promise<string> {
  if (filePath !== undefined && filePath !== "-") {
    return io.readFile(filePath);
  }
  return io.readStdin();
}

async function emitOutput(
  content: string,
  outputPath: string | undefined,
  io: CliIO,
): Promise<void> {
  if (outputPath !== undefined) {
    await io.writeFile(outputPath, content);
  } else {
    io.writeStdout(content);
  }
}

function parseInputForStats(
  text: string,
  filePath: string | undefined,
): { value: JsonValue; format: "json" | "taut" } {
  const lower = filePath?.toLowerCase() ?? "";
  if (lower.endsWith(".taut")) {
    return { value: parseCore(text), format: "taut" };
  }
  try {
    const parsed = JSON.parse(text) as JsonValue;
    return { value: parsed, format: "json" };
  } catch (jsonErr) {
    if (lower.endsWith(".json")) {
      throw jsonErr;
    }
    try {
      return { value: parseCore(text), format: "taut" };
    } catch {
      throw new Error(
        `Failed to parse input as JSON or TAUT: ${jsonErr instanceof Error ? jsonErr.message : String(jsonErr)}`,
      );
    }
  }
}

function formatErrorMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

export async function runCli(argv: readonly string[], io: CliIO = DEFAULT_IO): Promise<number> {
  if (argv.length === 0) {
    io.writeStdout(ROOT_HELP);
    return 0;
  }

  const first = argv[0]!;
  if (first === "-h" || first === "--help" || first === "help") {
    const target = argv[1];
    if (target && COMMAND_HELP[target]) {
      io.writeStdout(COMMAND_HELP[target]);
      return 0;
    }
    io.writeStdout(ROOT_HELP);
    return 0;
  }

  if (first === "-v" || first === "--version") {
    io.writeStdout(`taut ${CLI_VERSION} (Spec v1.1)\n`);
    return 0;
  }

  const command = first;
  const subArgs = argv.slice(1);

  if (!COMMAND_HELP[command]) {
    io.writeStderr(`Error: Unknown command "${command}". Run "taut --help" for usage.\n`);
    return 2;
  }

  try {
    if (command === "encode") {
      const parsed = parseArgs({
        args: subArgs,
        allowPositionals: true,
        strict: true,
        options: {
          from: { type: "string" },
          root: { type: "string" },
          "no-intern": { type: "boolean", default: false },
          output: { type: "string", short: "o" },
          help: { type: "boolean", short: "h", default: false },
        },
      });
      if (parsed.values.help) {
        io.writeStdout(COMMAND_HELP.encode!);
        return 0;
      }
      if (parsed.positionals.length > 1) {
        io.writeStderr("Error: Expected at most one input file.\n");
        return 2;
      }
      const filePath = parsed.positionals[0];
      const rawFrom = parsed.values.from?.trim().toLowerCase();
      let inputFormat: "json" | "jsonl";
      if (rawFrom === undefined) {
        const lowerPath = filePath?.toLowerCase() ?? "";
        inputFormat =
          lowerPath.endsWith(".jsonl") || lowerPath.endsWith(".ndjson") ? "jsonl" : "json";
      } else if (rawFrom === "json") {
        inputFormat = "json";
      } else if (rawFrom === "jsonl" || rawFrom === "ndjson") {
        inputFormat = "jsonl";
      } else {
        io.writeStderr(
          `Error: Unknown --from format "${parsed.values.from}". Expected "json", "jsonl", or "ndjson".\n`,
        );
        return 2;
      }
      const rootKey = parsed.values.root;
      if (rootKey !== undefined) {
        if (inputFormat !== "jsonl") {
          io.writeStderr("Error: --root can only be used with JSONL input (--from jsonl).\n");
          return 2;
        }
        if (rootKey.length === 0) {
          io.writeStderr("Error: --root requires a non-empty key name.\n");
          return 2;
        }
      }
      const input = await readInput(filePath, io);
      const data: JsonValue =
        inputFormat === "jsonl"
          ? rootKey !== undefined
            ? { [rootKey]: parseJsonl(input) }
            : parseJsonl(input)
          : (JSON.parse(input) as JsonValue);
      const out = stringifyTaut(data, { intern: !parsed.values["no-intern"] });
      await emitOutput(out, parsed.values.output, io);
      return 0;
    }

    if (command === "decode") {
      const parsed = parseArgs({
        args: subArgs,
        allowPositionals: true,
        strict: true,
        options: {
          pretty: { type: "boolean", default: false },
          output: { type: "string", short: "o" },
          help: { type: "boolean", short: "h", default: false },
        },
      });
      if (parsed.values.help) {
        io.writeStdout(COMMAND_HELP.decode!);
        return 0;
      }
      if (parsed.positionals.length > 1) {
        io.writeStderr("Error: Expected at most one input file.\n");
        return 2;
      }
      const input = await readInput(parsed.positionals[0], io);
      const data = parseCore(input);
      const json = parsed.values.pretty ? JSON.stringify(data, null, 2) : JSON.stringify(data);
      await emitOutput(`${json}\n`, parsed.values.output, io);
      return 0;
    }

    if (command === "format") {
      const parsed = parseArgs({
        args: subArgs,
        allowPositionals: true,
        strict: true,
        options: {
          "no-intern": { type: "boolean", default: false },
          write: { type: "boolean", short: "w", default: false },
          check: { type: "boolean", default: false },
          output: { type: "string", short: "o" },
          help: { type: "boolean", short: "h", default: false },
        },
      });
      if (parsed.values.help) {
        io.writeStdout(COMMAND_HELP.format!);
        return 0;
      }
      if (parsed.positionals.length > 1) {
        io.writeStderr("Error: Expected at most one input file.\n");
        return 2;
      }
      const filePath = parsed.positionals[0];
      if (parsed.values.write && (!filePath || filePath === "-")) {
        io.writeStderr("Error: --write requires an input file path.\n");
        return 2;
      }
      if (parsed.values.write && parsed.values.output !== undefined) {
        io.writeStderr("Error: --write and --output cannot be used together.\n");
        return 2;
      }
      const input = await readInput(filePath, io);
      const formatted = formatTaut(input, { intern: !parsed.values["no-intern"] });
      if (parsed.values.check) {
        if (input === formatted) {
          return 0;
        }
        io.writeStderr(
          `Not in canonical TAUT format${filePath ? `: ${filePath}` : ""}. Run "taut format" to fix.\n`,
        );
        return 1;
      }
      if (parsed.values.write && filePath) {
        await io.writeFile(filePath, formatted);
        return 0;
      }
      await emitOutput(formatted, parsed.values.output, io);
      return 0;
    }

    if (command === "validate") {
      const parsed = parseArgs({
        args: subArgs,
        allowPositionals: true,
        strict: true,
        options: {
          layer2: { type: "boolean", default: false },
          quiet: { type: "boolean", short: "q", default: false },
          json: { type: "boolean", default: false },
          output: { type: "string", short: "o" },
          help: { type: "boolean", short: "h", default: false },
        },
      });
      if (parsed.values.help) {
        io.writeStdout(COMMAND_HELP.validate!);
        return 0;
      }
      if (parsed.positionals.length > 1) {
        io.writeStderr("Error: Expected at most one input file.\n");
        return 2;
      }
      const filePath = parsed.positionals[0];
      const input = await readInput(filePath, io);
      const mode = parsed.values.layer2 ? "layer2" : "core";
      try {
        const meta = parsed.values.layer2 ? parseTaut(input).meta : undefined;
        if (!parsed.values.layer2) {
          parseCore(input);
        }
        if (parsed.values.json) {
          const payload = meta ? { valid: true, mode, meta } : { valid: true, mode };
          await emitOutput(`${JSON.stringify(payload, null, 2)}\n`, parsed.values.output, io);
        } else if (!parsed.values.quiet) {
          const label = filePath && filePath !== "-" ? filePath : "stdin";
          await emitOutput(`Valid TAUT (${mode}): ${label}\n`, parsed.values.output, io);
        }
        return 0;
      } catch (err) {
        if (parsed.values.json) {
          const errorDetail =
            err instanceof TautError
              ? {
                  code: err.code,
                  message: err.message,
                  line: err.line,
                  column: err.column,
                  offset: err.offset,
                }
              : {
                  code: "PARSE_ERROR",
                  message: formatErrorMessage(err),
                };
          await emitOutput(
            `${JSON.stringify({ valid: false, mode, error: errorDetail }, null, 2)}\n`,
            parsed.values.output,
            io,
          );
          return 1;
        }
        io.writeStderr(`Invalid TAUT: ${formatErrorMessage(err)}\n`);
        return 1;
      }
    }

    if (command === "patch") {
      const parsed = parseArgs({
        args: subArgs,
        allowPositionals: true,
        strict: true,
        options: {
          "no-intern": { type: "boolean", default: false },
          json: { type: "boolean", default: false },
          pretty: { type: "boolean", default: false },
          write: { type: "boolean", short: "w", default: false },
          output: { type: "string", short: "o" },
          help: { type: "boolean", short: "h", default: false },
        },
      });
      if (parsed.values.help) {
        io.writeStdout(COMMAND_HELP.patch!);
        return 0;
      }
      if (parsed.positionals.length !== 2) {
        io.writeStderr("Error: patch requires exactly two arguments: <base> <patch>.\n");
        return 2;
      }
      const [basePath, patchPath] = parsed.positionals as [string, string];
      if (basePath === "-" && patchPath === "-") {
        io.writeStderr('Error: <base> and <patch> cannot both read from stdin ("-").\n');
        return 2;
      }
      if (parsed.values.write && basePath === "-") {
        io.writeStderr("Error: --write requires <base> to be a file path.\n");
        return 2;
      }
      if (parsed.values.write && parsed.values.output !== undefined) {
        io.writeStderr("Error: --write and --output cannot be used together.\n");
        return 2;
      }
      const baseText = await readInput(basePath, io);
      const patchText = await readInput(patchPath, io);
      const { value: baseValue } = parseInputForStats(baseText, basePath);
      const patched = applyPatch(baseValue, patchText) as JsonValue;
      const emitJson = parsed.values.json || parsed.values.pretty;
      const out = emitJson
        ? `${parsed.values.pretty ? JSON.stringify(patched, null, 2) : JSON.stringify(patched)}\n`
        : stringifyTaut(patched, { intern: !parsed.values["no-intern"] });
      if (parsed.values.write) {
        await io.writeFile(basePath, out);
        return 0;
      }
      await emitOutput(out, parsed.values.output, io);
      return 0;
    }

    if (command === "recover") {
      const parsed = parseArgs({
        args: subArgs,
        allowPositionals: true,
        strict: true,
        options: {
          pretty: { type: "boolean", default: false },
          output: { type: "string", short: "o" },
          help: { type: "boolean", short: "h", default: false },
        },
      });
      if (parsed.values.help) {
        io.writeStdout(COMMAND_HELP.recover!);
        return 0;
      }
      if (parsed.positionals.length > 1) {
        io.writeStderr("Error: Expected at most one input file.\n");
        return 2;
      }
      const input = await readInput(parsed.positionals[0], io);
      const res = recoverTaut(input);
      const serializable = {
        value: res.value,
        meta: res.meta,
        truncated: res.truncated,
        truncatedAt: res.truncatedAt,
        activeSection: res.activeSection,
        error: res.error ? { name: res.error.name, message: res.error.message } : null,
      };
      const json = parsed.values.pretty
        ? JSON.stringify(serializable, null, 2)
        : JSON.stringify(serializable);
      await emitOutput(`${json}\n`, parsed.values.output, io);
      return 0;
    }

    if (command === "stats") {
      const parsed = parseArgs({
        args: subArgs,
        allowPositionals: true,
        strict: true,
        options: {
          tokenizer: { type: "string", short: "t", default: "estimate" },
          json: { type: "boolean", default: false },
          output: { type: "string", short: "o" },
          help: { type: "boolean", short: "h", default: false },
        },
      });
      if (parsed.values.help) {
        io.writeStdout(COMMAND_HELP.stats!);
        return 0;
      }
      if (parsed.positionals.length > 1) {
        io.writeStderr("Error: Expected at most one input file.\n");
        return 2;
      }
      const tokenizerName = parsed.values.tokenizer ?? "estimate";
      const tokenizer = await (io.resolveTokenizer ?? resolveTokenizer)(tokenizerName);
      const filePath = parsed.positionals[0];
      const input = await readInput(filePath, io);
      const { value, format: detected } = parseInputForStats(input, filePath);
      const report = computeStats(value, detected, tokenizer);
      const out = parsed.values.json
        ? `${JSON.stringify(report, null, 2)}\n`
        : formatStatsTable(report);
      await emitOutput(out, parsed.values.output, io);
      return 0;
    }

    if (command === "gbnf") {
      const parsed = parseArgs({
        args: subArgs,
        allowPositionals: true,
        strict: true,
        options: {
          "no-type-hints": { type: "boolean", default: false },
          "allow-envelope": { type: "boolean", default: false },
          "allow-intern": { type: "boolean", default: false },
          "allow-multiline": { type: "boolean", default: false },
          "bare-strings": { type: "boolean", default: false },
          "curly-quantifiers": { type: "boolean", default: false },
          "no-comments": { type: "boolean", default: false },
          json: { type: "boolean", default: false },
          output: { type: "string", short: "o" },
          help: { type: "boolean", short: "h", default: false },
        },
      });
      if (parsed.values.help) {
        io.writeStdout(COMMAND_HELP.gbnf!);
        return 0;
      }
      if (parsed.positionals.length > 1) {
        io.writeStderr("Error: Expected at most one input schema file.\n");
        return 2;
      }
      const input = await readInput(parsed.positionals[0], io);
      const schema = JSON.parse(input) as JsonSchema;
      const compiled = compileSchemaToGbnf(schema, {
        emitTypeHints: !parsed.values["no-type-hints"],
        allowEnvelope: parsed.values["allow-envelope"],
        allowInterning: parsed.values["allow-intern"],
        allowMultiline: parsed.values["allow-multiline"],
        stringStyle: parsed.values["bare-strings"] ? "bare-or-quoted" : "quoted",
        useCurlyQuantifiers: parsed.values["curly-quantifiers"],
        includeHeaderComment: !parsed.values["no-comments"],
      });
      if (parsed.values.json) {
        const validation = validateGbnf(compiled.grammar);
        const payload = {
          grammar: compiled.grammar,
          stats: compiled.stats,
          validation,
        };
        await emitOutput(`${JSON.stringify(payload, null, 2)}\n`, parsed.values.output, io);
      } else {
        await emitOutput(compiled.grammar, parsed.values.output, io);
      }
      return 0;
    }

    return 2;
  } catch (err) {
    if (err instanceof UnknownTokenizerError) {
      io.writeStderr(`Error: ${err.message}\n`);
      return 2;
    }
    if (
      err instanceof TypeError &&
      "code" in err &&
      typeof (err as { code?: unknown }).code === "string" &&
      ((err as { code: string }).code.startsWith("ERR_PARSE_ARGS"))
    ) {
      io.writeStderr(`Error: ${err.message}\n`);
      return 2;
    }
    io.writeStderr(`Error: ${formatErrorMessage(err)}\n`);
    return 1;
  }
}
