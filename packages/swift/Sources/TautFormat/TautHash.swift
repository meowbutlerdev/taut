import Foundation

public enum TautHash {
    private static let fnvOffsetBasis: UInt64 = 0xcbf29ce484222325
    private static let fnvPrime: UInt64 = 0x100000001b3

    /// Computes the deterministic 13-character zero-padded lowercase Base36
    /// representation of FNV-1a 64-bit over the UTF-8 bytes of `input`.
    public static func fnv1a64Base36(_ input: String) -> String {
        var hash = fnvOffsetBasis
        for byte in input.utf8 {
            hash ^= UInt64(byte)
            hash = hash &* fnvPrime
        }
        let raw = String(hash, radix: 36, uppercase: false)
        if raw.count >= 13 {
            return raw
        }
        return String(repeating: "0", count: 13 - raw.count) + raw
    }

    public static func utf8ByteLength(_ input: String) -> Int {
        input.utf8.count
    }

    public struct InternDictionary: Sendable {
        public let stringToId: [String: String]
        public let entries: [(id: String, value: String)]
    }

    /// Deterministically assigns collision-free hash IDs (`slice(1, 5)`, extending
    /// on collision) for a set of interned strings.
    public static func buildInternDictionary(_ strings: [String]) -> InternDictionary {
        if strings.isEmpty {
            return InternDictionary(stringToId: [:], entries: [])
        }

        var fullHashes: [String: [Character]] = [:]
        fullHashes.reserveCapacity(strings.count)
        var assigned: [String: Int] = [:]
        assigned.reserveCapacity(strings.count)

        for s in strings {
            fullHashes[s] = Array(fnv1a64Base36(s))
            assigned[s] = 4
        }

        var hasCollision = true
        while hasCollision {
            hasCollision = false
            var buckets: [String: [String]] = [:]
            for s in strings {
                let len = assigned[s]!
                let chars = fullHashes[s]!
                let id = String(chars[1..<(1 + len)])
                buckets[id, default: []].append(s)
            }

            for group in buckets.values where group.count > 1 {
                hasCollision = true
                for s in group {
                    let cur = assigned[s]!
                    if cur < 12 {
                        assigned[s] = cur + 1
                    } else {
                        hasCollision = false
                    }
                }
            }
        }

        var stringToId: [String: String] = [:]
        stringToId.reserveCapacity(strings.count)
        var entries: [(id: String, value: String)] = []
        entries.reserveCapacity(strings.count)

        for s in strings {
            let len = assigned[s]!
            let id = String(fullHashes[s]![1..<(1 + len)])
            stringToId[s] = id
            entries.append((id: id, value: s))
        }

        entries.sort { $0.id.utf16.lexicographicallyPrecedes($1.id.utf16) }
        return InternDictionary(stringToId: stringToId, entries: entries)
    }
}
