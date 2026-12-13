# `taut-format` (Python)

Zero-dependency Python 3.10+ implementation of **TAUT (Spec v1.1)** (*Token-Aligned Unified Text*) — 1-byte LL(1) parser, deterministic Canonical Form serializer, heuristic-free `@.` streaming truncation recovery engine, and Layer 2 `%mode patch` incremental patch applier.

Verified against all **115 language-agnostic conformance test vectors** in `spec/conformance/`.

## Install

```bash
pip install taut-format
```

## Quick Start

```python
import taut_format as taut

payload = {
    "users": [
        {"id": 1, "name": "Alice", "role": "admin"},
        {"id": 2, "name": "Bob"},
    ]
}

# Serialize to Canonical TAUT (alias: taut.dumps)
text = taut.stringify(payload)

# Strict Layer 1 Core parse (pure JSON 1:1, alias: taut.loads)
data = taut.parse_core(text)
assert data == payload

# Heuristic-free truncation recovery (even on newline boundary without "@.")
rec = taut.recover("@users[id name]\n1 Alice\n2 Bob\n")
assert rec.truncated is True
assert rec.active_section == "users"
assert rec.value == {"users": [{"id": 1, "name": "Alice"}, {"id": 2, "name": "Bob"}]}

# Layer 2 Native Incremental Patch
patched = taut.apply_patch(
    {"users": [{"id": 1, "name": "Alice", "active": False}]},
    "%v 1\n%mode patch\n@users[id!:i active:b]\n1 true\n@.\n",
)
assert patched == {"users": [{"id": 1, "name": "Alice", "active": True}]}
```

## Streaming Parser

```python
from taut_format import TautStreamParser

rows = []
stream = TautStreamParser(on_record=lambda rec: rows.append(rec.value), retain_buffer=False)
stream.push("@users[id name]\n1 Alice\n")
stream.push("2 Bob\n@.\n")
assert stream.is_complete is True
assert rows == [{"id": 1, "name": "Alice"}, {"id": 2, "name": "Bob"}]
```

## Running Tests

```bash
cd packages/python
PYTHONPATH=src python3 -m unittest discover -s tests -v
```

## License

MIT
