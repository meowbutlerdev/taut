# taut-format (Go)

Official zero-dependency Go implementation of **TAUT (Token-Aligned Unified Text, Spec v1.1)**.

- **Zero External Dependencies:** Pure Go standard library only (`go 1.21+`).
- **100% Spec v1.1 Conformance:** Verified against all 115 language-agnostic vectors in `spec/conformance/` (`valid`, `invalid`, `roundtrip`, `truncation`, `layer2`) plus incremental streaming and 1,500-case deterministic fuzzing.
- **Full Feature Set:** `ParseCore`, `Parse`, `ParseWithRecovery`, `Recover`, `Stringify`, `Format`, `ApplyPatch`, `StreamParser`, and `FromJSON` / `ToJSON` bridge.

## Quick Start

```go
package main

import (
	"fmt"
	taut "github.com/meowbutlerdev/taut/packages/go"
)

func main() {
	data := map[string]any{
		"users": []any{
			map[string]any{"id": 1, "name": "Alice", "role": "admin"},
			map[string]any{"id": 2, "name": "Bob"},
		},
	}

	// Canonical TAUT v1.1 serialization
	text, err := taut.Stringify(data, nil)
	if err != nil {
		panic(err)
	}
	fmt.Println(text)

	// Strict Layer 1 Core parsing (1:1 JSON lossless)
	parsed, err := taut.ParseCore(text)
	if err != nil {
		panic(err)
	}
	fmt.Printf("%#v\n", parsed)

	// Heuristic-free truncation recovery
	rec := taut.Recover("@users[id name]\n1 Alice\n2 Bob\n", nil)
	fmt.Printf("truncated=%v activeSection=%v\n", rec.Truncated, rec.ActiveSection)
}
```

## Running Tests

```bash
cd packages/go
go test -v ./...
```
