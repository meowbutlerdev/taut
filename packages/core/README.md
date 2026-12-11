# `@taut-format/core`

Zero-dependency TypeScript ESM reference implementation of **TAUT v1.0** (*Token-Aligned Unified Text*) — an AI-native, 100% lossless 1:1 JSON wire format engineered for LLM token efficiency, constrained decoding (`spec/taut.gbnf`), deterministic mid-stream truncation recovery (`@.`), and zero-noise Git diffs.

## Install

```bash
npm install @taut-format/core
```

## Quick Start

```ts
import {
  applyPatch,
  format,
  parse,
  parseCore,
  recover,
  stringify,
  TautStreamParser,
} from "@taut-format/core";

// 1. Canonical JSON -> TAUT v1.0 (sorted keys, 0-indent, $hash interning, @. EOF)
const taut = stringify({
  users: [
    { id: 1, name: "Alice", role: "admin" },
    { id: 2, name: "Bob" },
  ],
});

// 2. Strict Layer 1 Core parse (100% lossless JSON 1:1 round-trip)
const data = parseCore(taut);

// 3. Heuristic-free truncation recovery (detects missing "@." even on clean newline cutoff)
const recovered = recover("@users[id name]\n1 Alice\n2 Bob\n");
// => { value: { users: [{ id: 1, name: "Alice" }, { id: 2, name: "Bob" }] }, truncated: true, ... }

// 4. Layer 2 native incremental patch (%mode patch)
const patched = applyPatch(
  { users: [{ id: 1, name: "Alice", active: false }] },
  "%v 1\n%mode patch\n@users[id!:i active:b]\n1 true\n@.\n",
);
```

## Key Properties

- **Zero runtime dependencies**, strict TypeScript ESM (`Node >= 20`, browsers, Cloudflare Workers, Deno, Bun)
- **Linear O(N) single-pass LL(1) parser** (`67–76 MB/s` in pure JS/TS, verified up to 10 MB streaming)
- **105 language-agnostic conformance vectors** + 3,000-case randomized JSON round-trip fuzzing
- **Verified `llama.cpp` GBNF grammar** (`spec/taut.gbnf`)

## License

MIT
