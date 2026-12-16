# `@taut-format/cli`

Zero-dependency command-line interface for **TAUT (Spec v1.1)** (*Token-Aligned Unified Text*) — encode JSON to Canonical TAUT, decode back to lossless JSON, format `.taut` files, recover truncated streams, and inspect byte/token savings from your terminal.

## Install

```bash
npm install -g @taut-format/cli
# or run directly without global install:
npx @taut-format/cli stats data.json
```

## Usage

```bash
taut encode   [file]           [--from json|jsonl] [--root <key>] [--no-intern] [-o <file>]
taut decode   [file]           [--pretty] [-o <file>]
taut format   [file]           [--no-intern] [--write | --check | -o <file>]
taut validate [file]           [--layer2] [--quiet | --json] [-o <file>]
taut patch    <base> <patch>   [--no-intern] [--json | --pretty] [--write | -o <file>]
taut recover  [file]           [--pretty] [-o <file>]
taut stats    [file]           [-t|--tokenizer <name>] [--json] [-o <file>]
taut gbnf     [file]           [--no-type-hints] [--allow-envelope] [--allow-intern] [--json] [-o <file>]
```

All commands read from `stdin` when `[file]` is omitted (or `-`) and write to `stdout` unless `-o, --output` or `--write` is provided.

### Examples

```bash
# Convert JSON to Canonical TAUT
taut encode payload.json -o payload.taut

# Convert JSONL / NDJSON logs into a TAUT table (auto-detected by .jsonl/.ndjson or explicit --from jsonl)
taut encode events.jsonl --root events -o events.taut
cat events.jsonl | taut encode --from jsonl --no-intern

# Disable $hash interning (recommended when prioritizing small-model read accuracy)
cat payload.json | taut encode --no-intern

# Lossless round-trip decode back to pretty JSON
taut decode payload.taut --pretty

# Canonicalize a .taut file in place or check in CI
taut format config.taut --write
taut format config.taut --check

# Strictly validate a .taut file in CI (exit 0 = valid, 1 = invalid)
taut validate config.taut --quiet
taut validate delta.taut --layer2 --json

# Apply a Layer 2 %mode patch document onto a base TAUT or JSON file
taut patch base.taut delta.taut -o updated.taut
cat delta.taut | taut patch base.json - --pretty

# Recover committed records from a truncated stream (even without "@.")
printf '@users[id name]\n1 Alice\n2 Bob\n' | taut recover --pretty

# Compare UTF-8 bytes and tokens (zero-dependency o200k estimate by default)
taut stats payload.json
taut stats payload.json --json

# Optional exact tokenizers (uses installed gpt-tokenizer, llama3-tokenizer-js, or mistral-tokenizer-js)
taut stats payload.json --tokenizer o200k
taut stats payload.json --tokenizer cl100k --json
taut stats payload.json --tokenizer llama3

# Compile a JSON Schema into a dedicated TAUT GBNF grammar (llama.cpp / xgrammar / Outlines)
taut gbnf schema.json -o schema.gbnf
taut gbnf schema.json --json
```

## License

MIT
