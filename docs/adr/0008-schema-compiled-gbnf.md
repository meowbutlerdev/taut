# ADR-0008: Schema-Compiled GBNF Generator (`@taut-format/schema-gbnf`)

- **Status:** Accepted
- **Date:** 2026-12-14

## Context

`spec/taut.gbnf` provides a compact, general-purpose Context-Free Grammar (CFG) for constrained decoding of arbitrary TAUT v1.1 documents. Because a generic CFG cannot express context-sensitive constraints across arbitrary schemas, `spec/taut.gbnf` intentionally permits:
1. Any number of table cells per row (`1+` cells) rather than locking the exact column count `N`.
2. Any valid TAUT value type in any key-value line or table cell rather than locking per-field and per-column types.
3. Arbitrary keys and section paths rather than locking schema-defined properties and requiredness.

When an application already has a **JSON Schema** (Draft 2020-12 or Draft-07) for LLM Structured Outputs—such as tool-call payloads, extraction records, or database rows—compiling that JSON Schema into a **dedicated TAUT GBNF grammar** unlocks the full power of constrained decoding in `llama.cpp`, `xgrammar`, and `Outlines`:
- Zero column-count mismatches (`E_TABLE_COL_MISMATCH` becomes structurally impossible).
- Zero type errors (integers, numbers, booleans, nulls, enums, and formatted strings are enforced at token-sampling time).
- Exact separation of absent keys (`~`, permitted only on optional columns) and explicit `null` (permitted only on nullable types).
- Canonical bare literals for safe `enum` and `const` strings, eliminating quote tokens without risking the Norway problem (`true`/`false`/`null` are always quoted when used as string literals).

## Decision

### 1. Package Scope & Zero-Dependency Policy
- Introduce a dedicated zero-dependency TypeScript ESM package **`@taut-format/schema-gbnf`** (`packages/schema-gbnf/`), following the `@taut-format/*` workspace scope and Lockstep versioning policy.
- Expose a CLI subcommand **`taut gbnf [schema.json]`** in `@taut-format/cli`.

### 2. Formal Soundness & Engine Compatibility Invariants
Every grammar $G_S = \text{compileSchemaToGbnf}(S)$ MUST satisfy four invariants:
1. **TAUT Subset Soundness:** $L(G_S) \subseteq L(\text{spec/taut.gbnf})$. Every string accepted by $G_S$ is valid TAUT v1.1 (0-indent, single-space separators, LF newlines, explicit `@.\n` EOF sentinel).
2. **Schema Soundness:** For every string $x \in L(G_S)$, `parseCore(x)` succeeds and produces a JSON value conforming to $S$.
3. **Static CFG Well-Formedness:** $G_S$ has a `root` rule, `0` undefined references, `0` unreachable rules, `0` left-recursive rules, and `0` nullable unbounded loops (`(a?)*`).
4. **Backend Portability:** Every rule is emitted on a single line (required by `llama.cpp` `llama-grammar.cpp`), and bounded quantifiers expand explicitly by default (`useCurlyQuantifiers: false`) for maximum compatibility across `llama.cpp`, `xgrammar`, and `Outlines`.

### 3. JSON Schema to TAUT GBNF Compilation Rules

| JSON Schema Construct | Compiled TAUT GBNF Representation |
| :--- | :--- |
| `type: "null"` | `"null"` |
| `type: "boolean"` | `"true" \| "false"` |
| `type: "integer"` | `integer` (`uint` when `minimum >= 0`) |
| `type: "number"` | `number` (RFC 8259 JSON number) |
| `type: "string"` | `quoted-string` by default (100% Norway-safe); optional `stringStyle: "bare-or-quoted"` and `allowMultiline: true` for KV lines; specialized rules for `format` (`date`, `time`, `date-time`, `uuid`, `email`, `ipv4`, `uri`) and bounded `minLength`/`maxLength` |
| `enum` / `const` | Exact canonical TAUT scalar literals (unquoted bare literal when matching `bare-value` and not `true`/`false`/`null`, otherwise JSON-quoted) |
| `type: ["T", "null"]` | Union of `T` and `"null"` |
| `type: "object"` (root / nested) | Deterministic UTF-8 codepoint-sorted properties: direct KV lines (`key value\n`) followed by child sections (`@path\n`, `@path[cols]\n`, `@path[]\n`). Optional properties wrapped in `(...)?`. Nullable objects (`["object", "null"]`) emit inline (`{...} \| "null"`) to guarantee mutual exclusion. |
| `type: "array"` of table-eligible objects | Locked table header `@path[col1!:t? col2:t ...]\n` (exact sorted columns, optional `x-taut-pk` `!` and `:i/:n/:s/:b/:a/:o/?` type hints) + fixed-$N$-column row rule where optional columns allow `~` and nullable columns allow `"null"`. Supports `minItems`/`maxItems` (including 0-row empty tables). |
| `type: "array"` of complex objects | Array cursor sections `@path[]\n` when optional or `minItems >= 1`; inline array of inline objects when required with `minItems === 0` (preserving `kv-line* section*` order and mutual exclusion with `[]`). |
| `type: "array"` of primitives / `prefixItems` | Inline array `[]` or `[item (" " item)*]` with exact `minItems`/`maxItems` or tuple positions. |
| `$defs` / `definitions` & `$ref` | Local JSON Pointer resolution (`#/$defs/...`, `#/definitions/...`, `#`). Recursive back-edges automatically lower to inline object rules to keep the grammar finite and free of left recursion. |
| `allOf` / `anyOf` / `oneOf` | `allOf` merges object constraints; `anyOf`/`oneOf` simplifies nullable pairs and compiles general unions to unambiguous alternations. |

### 4. Public API
```ts
export function compileSchemaToGbnf(
  schema: JsonSchema,
  options?: GbnfCompileOptions,
): CompiledGbnf;

export function validateGbnf(grammar: string): GbnfValidationReport;
```

## Consequences

- **Zero Structural Hallucinations:** LLMs constrained by `@taut-format/schema-gbnf` cannot drop required columns, misalign table rows, emit invalid enum tokens, or forget `@.` EOF termination.
- **Canonical Output Directly from Decoding:** Deterministic property and column sorting produces Canonical TAUT directly during generation with zero post-processing.
- **Zero Runtime Overhead:** Pure TypeScript with zero runtime dependencies runs identically in Node.js, Deno, Bun, browsers, and Edge workers.
