# ADR-0002: Two-Layer Architecture: Strict JSON 6-Type Core vs. Envelope, Patch & Blob Extensions

- **Status:** Accepted
- **Date:** 2026-12-10

## Context

AI-agent workflows frequently need capabilities beyond pure JSON data:
- Out-of-band agent metadata (`count` expectations, schema versions, source identifiers),
- Incremental partial updates (patching specific keys or table rows without re-emitting an entire document),
- External references for binary or large payloads (images, PDFs, large logs) to avoid Base64 token explosions.

However, embedding non-JSON types or metadata directly inside the core data payload would violate TAUT's non-negotiable **JSON 1:1 lossless roundtrip** invariant (`parse(stringify(json)) === json`).

## Decision

Partition TAUT v1.0 into two strictly separated layers sharing a single 1-byte LL(1) scanner:

### Layer 1: TAUT Core (`taut/core`)
- Strictly models the **6 standard JSON types** (`null`, `boolean`, `number`, `string`, `array`, `object`).
- Includes path sections (`@path`), tables (`@path[cols]`), array cursors (`@path[]`), root values (`@=`), hash-based string interning (`$id`), lossless `|` multiline strings, and the `@.` EOF sentinel.
- Guarantees `parseCore(stringify(v))` is deeply equal to `v` for all valid JSON values (`-0` normalized to `0` per RFC 8259; `NaN`/`Infinity` rejected).

### Layer 2: Envelope, Patch & Blob Extensions
1. **Envelope Metadata (`%` directives):**
   - Optional top-of-document lines prefixed with `%` (e.g., `%v 1`, `%mode full|patch`, `%count users=150`, `%schema "..."`, `%src "..."`).
   - Strictly separated from the JSON payload: `parse()` returns `{ data, meta, truncated, warnings }`, while `parseCore()` returns pure JSON `data`.
2. **Incremental Patch Mode (`%mode patch`):**
   - Reuses the exact Core path and table syntax with deterministic shallow-merge, key/section deletion (`~key`, `@path ~`), and PK-based table row upsert/delete (`!`, `~<pk>`).
3. **External Binary / Large Blob Reference (`&` sigil):**
   - Represents large or binary payloads via compact typed pointers (e.g., `&sha256:9f86d081884c;mime=image/png;bytes=42100` or `&ref:asset_01`).
   - Rejected in strict Core JSON-only mode; parsed into typed `TautBlobRef` nodes in Layer 2 mode (with optional explicit JSON downgrade representation when interoperating with JSON-only pipelines).
   - High-density inline numeric vector literals (e.g., `#f32[...]`) are intentionally deferred beyond v1.0 to keep the v1.0 grammar compact; large embeddings should use `&ref:` sidecar pointers.

## Consequences

- **Pure JSON Guarantee Preserved:** Core serialization and parsing remain 100% lossless and unpolluted by metadata or custom types.
- **Zero-Boilerplate Agent Ergonomics:** Metadata, streaming count verification, incremental patches, and Base64 avoidance work natively on the same scanner and grammar foundation.
- **Clean Upgrade Path:** Future extensions (such as typed numeric vectors) can be added in Layer 2 without breaking Core compatibility.
