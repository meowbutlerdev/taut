import { readFileSync } from "node:fs";
import { readFile as fsReadFile, writeFile as fsWriteFile } from "node:fs/promises";
import { parseArgs } from "node:util";
import {
  format as formatTaut,
  parseCore,
  recover as recoverTaut,
  stringify as stringifyTaut,
  type JsonValue,
} from "@taut-format/core";
import { computeStats, formatStatsTable } from "./stats.js";

export interface CliIO {
  readStdin(): Promise<string>;
  readFile(path: string): Promise<string>;
  writeFile(path: string, content: string): Promise<void>;
  writeStdout(text: string): void;
  writeStderr(text: string): void;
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
  taut <command> [file] [options]

Commands:
  encode  [file]   Convert JSON to Canonical TAUT
  decode  [file]   Convert TAUT to JSON
  format  [file]   Canonicalize TAUT input
  recover [file]   Recover valid records from truncated TAUT (outputs JSON)
  stats   [file]   Compare UTF-8 bytes and o200k-estimated tokens (JSON or TAUT input)

Global Options:
  -h, --help       Show help (use "taut <command> --help" for command options)
  -v, --version    Show CLI version

Examples:
  taut encode data.json -o data.taut
  cat data.json | taut encode --no-intern
  taut decode data.taut --pretty
  taut format data.taut --write
  taut format data.taut --check
  taut stats data.json
`;

const COMMAND_HELP: Record<string, string> = {
  encode: `Usage: taut encode [file] [options]

Convert JSON (from [file] or stdin) to Canonical TAUT.

Options:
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
  recover: `Usage: taut recover [file] [options]

Deterministically recover committed records from truncated TAUT (outputs JSON).

Options:
  --pretty             Pretty-print JSON with 2-space indentation
  -o, --output <file>  Write output to file instead of stdout
  -h, --help           Show this help message
`,
  stats: `Usage: taut stats [file] [options]

Compare UTF-8 bytes and o200k_base-calibrated token estimates for JSON or TAUT input.

Options:
  --json               Output machine-readable JSON instead of a table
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
      const input = await readInput(parsed.positionals[0], io);
      const data = JSON.parse(input) as JsonValue;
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
      const filePath = parsed.positionals[0];
      const input = await readInput(filePath, io);
      const { value, format: detected } = parseInputForStats(input, filePath);
      const report = computeStats(value, detected);
      const out = parsed.values.json
        ? `${JSON.stringify(report, null, 2)}\n`
        : formatStatsTable(report);
      await emitOutput(out, parsed.values.output, io);
      return 0;
    }

    return 2;
  } catch (err) {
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
