#!/usr/bin/env node
import { LSP_VERSION, startStdioLanguageServer } from "./server.js";

const args = process.argv.slice(2);

if (args.includes("-v") || args.includes("--version")) {
  process.stdout.write(`taut-lsp ${LSP_VERSION}\n`);
  process.exit(0);
}

if (args.includes("-h") || args.includes("--help")) {
  process.stdout.write(
    [
      `taut-lsp ${LSP_VERSION} — Zero-dependency LSP 3.17 server for TAUT (.taut)`,
      "",
      "Usage:",
      "  taut-lsp [--stdio]",
      "",
      "Options:",
      "  --stdio        Communicate over stdin/stdout (default)",
      "  -v, --version  Print version and exit",
      "  -h, --help     Show this help message",
      "",
    ].join("\n"),
  );
  process.exit(0);
}

startStdioLanguageServer();
