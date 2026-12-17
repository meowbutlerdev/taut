# `taut-format` (Rust)

Official zero-dependency Rust implementation of **TAUT** (*Token-Aligned Unified Text*, Spec v1.1).

- **Zero external dependencies** (`std` only)
- **1-byte LL(1) single-pass parser** (`parse`, `parse_core`, `parse_with_recovery`)
- **Deterministic Canonical Form serializer** (`stringify`, `format`) including Hybrid Tables (`@path[.]`, `@path[+]`) and FNV-1a 64-bit `$hash` value interning
- **Heuristic-free streaming truncation recovery** (`recover`, `TautStreamParser`)
- **Layer 2 incremental patch applier** (`apply_patch`)
- **Built-in RFC 8259 JSON bridge** (`from_json`, `to_json`, `parse_json`, `stringify_json`)
- **Verified against all 115 language-agnostic conformance vectors** + 1,500-case deterministic fuzzing

## Installation

```bash
cargo add taut-format
```

Or in `Cargo.toml`:

```toml
[dependencies]
taut-format = "1.8.1"
```

## Quick Start

```rust
use taut_format::{parse_core, recover, stringify, ParseOptions, StringifyOptions, TautValue};

let taut = taut_format::from_json(
    r#"{"users":[{"id":1,"name":"Alice"},{"id":2,"name":"Bob"}]}"#,
    &StringifyOptions::default(),
)?;

let value: TautValue = parse_core(&taut)?;
let canonical = stringify(&value, &StringifyOptions::default())?;

// Deterministic truncation recovery (missing "@.")
let rec = recover("@users[id name]\n1 Alice\n2 Bob\n", ParseOptions::default());
assert!(rec.truncated);
assert!(rec.value.is_some());
```

## Running Tests

```bash
cargo test --manifest-path packages/rust/Cargo.toml
```

## License

MIT
