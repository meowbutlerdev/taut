# `TautFormat` (Swift)

Zero-dependency Swift implementation of **TAUT (Spec v1.1)** (*Token-Aligned Unified Text*) — 1-byte LL(1) single-pass parser, deterministic Canonical Form serializer (with Hybrid Tables & FNV-1a 64-bit `$hash` interning), heuristic-free `@.` truncation recovery, Layer 2 incremental patch applier, and a lossless `JSON Data ↔ TAUT` bridge for Swift `Codable` workflows.

## Swift Package Manager

Add `packages/swift` as a local package or reference the repository in `Package.swift`:

```swift
dependencies: [
    .package(path: "../taut/packages/swift")
]
```

## Quick Start

```swift
import Foundation
import TautFormat

// 1. Parse & stringify TAUT values
let value = try Taut.parseCore("@users[id name]\n1 Alice\n2 Bob\n@.\n")
let canonical = try Taut.stringify(value)

// 2. Heuristic-free truncation recovery
let recovered = Taut.recover("@users[id name]\n1 Alice\n2 Bob\n")
// recovered.truncated == true

// 3. Lossless Codable bridge (preserves JSONEncoder/JSONDecoder strategies & supports dual-read)
let jsonData = try JSONEncoder().encode(myCodableValue)
let tautData = try Taut.fromJSONData(jsonData)

// Reads both legacy JSON and TAUT payloads transparently:
let normalizedJSON = try Taut.decodeDualJSONData(tautData)
let restored = try JSONDecoder().decode(MyCodableType.self, from: normalizedJSON)
```

## Testing (115 Conformance Vectors)

```bash
cd packages/swift
swift test
```

## License

MIT
