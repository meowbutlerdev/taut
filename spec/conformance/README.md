# TAUT v1.0 Language-Agnostic Conformance Suite

This directory contains language-neutral JSON test vectors for validating any **TAUT v1.0** parser, canonical serializer/formatter, streaming truncation recovery engine, and Layer 2 (Envelope / Patch / Blob) processor across languages (TypeScript, Rust, Go, Python, etc.).

## Directory Layout

| Directory | Purpose |
| :--- | :--- |
| `valid/` | Valid Core `.taut` documents (including `@=` root scalars, `@path` sections, `@path[cols]` tables, `@path[]` cursors, `$hash` interning, `\|` multiline, and `@.` EOF) and their exact expected JSON values. |
| `invalid/` | Malformed `.taut` documents that strict Core parsers MUST reject with a syntax/semantic error. |
| `roundtrip/` | Canonical serialization (`JSON -> TAUT -> JSON`) and formatting (`TAUT -> Canonical TAUT`) vectors. |
| `truncation/` | Heuristic-free streaming & unexpected-EOF recovery vectors anchored by the `@.` EOF sentinel. |
| `layer2/` | Layer 2 Envelope (`%`), Incremental Patch (`%mode patch`), and External Blob (`&`) vectors. |

## Fixture Schemas

### 1. `valid/*.json`

```json
{
  "category": "valid",
  "suite": "<suite-name>",
  "cases": [
    {
      "id": "<unique-case-id>",
      "description": "<human-readable rule>",
      "input": "<raw TAUT v1.0 text>",
      "expected": "<expected JSON value>",
      "checkOwnProperty": ["__proto__"]
    }
  ]
}
```

- Runners MUST parse `input` using `parseCore()` and assert deep structural equality with `expected` (preserving `null` vs absent `~`, `true` vs `"true"`, `0` vs `"0"`).
- When `checkOwnProperty` is present, JS/TS runners MUST verify that each listed key exists as an ordinary own data property without mutating `Object.prototype`.

### 2. `invalid/*.json`

```json
{
  "category": "invalid",
  "suite": "<suite-name>",
  "cases": [
    {
      "id": "<unique-case-id>",
      "description": "<human-readable rule>",
      "input": "<malformed TAUT v1.0 text>",
      "errorCode": "<informative error category>"
    }
  ]
}
```

- Strict Core parsers MUST reject every `input` in `invalid/*.json`.

### 3. `roundtrip/*.json`

```json
{
  "category": "roundtrip",
  "suite": "<suite-name>",
  "cases": [
    {
      "id": "<unique-case-id>",
      "description": "<human-readable rule>",
      "json": "<input JSON value>",
      "canonical": "<exact expected canonical TAUT string (optional when expectInterning is true)>",
      "nonCanonicalInput": "<optional non-canonical TAUT input>",
      "expectInterning": false,
      "internedStrings": []
    }
  ]
}
```

- When `canonical` is provided, runners MUST verify:
  1. `stringify(json) === canonical` (exact byte-for-byte match, LF line endings, 0-indent, terminated by `@.\n`).
  2. `parseCore(canonical)` deep-equals `json`.
  3. If `nonCanonicalInput` is present, `stringify(parseCore(nonCanonicalInput)) === canonical`.
- When `expectInterning` is `true`, runners MUST verify that `stringify(json)` defines `$<hash>` dictionary entries matching `fnv1a64(utf8).toString(36).padStart(13, "0").slice(1, 5)` for every string in `internedStrings`, that `parseCore(stringify(json))` deep-equals `json`, and that `stringify(parseCore(stringify(json))) === stringify(json)`.

### 4. `truncation/*.json`

```json
{
  "category": "truncation",
  "suite": "recovery",
  "cases": [
    {
      "id": "<unique-case-id>",
      "description": "<human-readable rule>",
      "input": "<complete, truncated, or malformed TAUT v1.0 text>",
      "expected": {
        "value": "<recovered JSON value or null when expectError is true>",
        "truncated": true,
        "activeSection": "<last active section path or null>",
        "expectError": false
      }
    }
  ]
}
```

- Any document lacking the `@.` EOF sentinel MUST return `truncated: true` (even when ending cleanly on `\n`).
- When `expected.expectError` is `true`, the recovery parser MUST report a genuine mid-stream syntax error rather than silently treating malformed syntax as EOF truncation.

### 5. `layer2/*.json`

Covers:
- `envelope` cases: verify `parse(input)` returns `{ data, meta, truncated, warnings }`.
- `patch` cases: verify `applyPatch(baseJson, patchTaut)` produces `expected`.
- `blob` cases: verify `parse(input)` produces typed `blob_ref` nodes while `parseCore(input)` rejects `&`.
