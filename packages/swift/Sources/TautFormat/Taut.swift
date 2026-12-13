import Foundation

/// Public entrypoint for TAUT (Spec v1.1) in Swift.
public enum Taut {
    /// Strict Layer 1 Core parser: returns pure JSON-compatible `TautValue`,
    /// rejects Layer 2 `&` blobs and patch ops, and requires `@.` EOF sentinel.
    public static func parseCore(_ input: String) throws -> TautValue {
        let res = TautParser.internalParse(input, coreOnly: true, recoverMode: false)
        if let err = res.error {
            throw err
        }
        return res.value ?? .object([:])
    }

    /// Full Layer 2 parser supporting `%` envelope directives, `$hash` interning, and `&` blob refs.
    public static func parse(_ input: String, options: ParseOptions = .init()) throws -> ParseResult {
        let res = TautParser.internalParse(input, coreOnly: options.coreOnly, recoverMode: false)
        if let err = res.error {
            throw err
        }
        return ParseResult(
            data: res.value ?? .object([:]),
            meta: res.meta,
            truncated: res.truncated,
            warnings: res.warnings
        )
    }

    /// Heuristic-free deterministic truncation recovery for streams missing `@.`.
    public static func recover(_ input: String, options: ParseOptions = .init()) -> RecoveryResult {
        let res = TautParser.internalParse(input, coreOnly: options.coreOnly, recoverMode: true)
        return RecoveryResult(
            value: res.value,
            meta: res.meta,
            truncated: res.truncated,
            truncatedAt: res.truncatedAt,
            activeSection: res.activeSection,
            error: res.error
        )
    }

    /// Serializes a `TautValue` into deterministic TAUT Canonical Form (Spec v1.1).
    public static func stringify(_ value: TautValue, options: StringifyOptions = .init()) throws -> String {
        try TautSerializer.stringify(value, options: options)
    }

    /// Formats any valid Layer 1 Core TAUT document into Canonical Form.
    public static func format(_ input: String, options: StringifyOptions = .init()) throws -> String {
        try stringify(try parseCore(input), options: options)
    }

    /// Applies a Layer 2 `%mode patch` TAUT document non-destructively onto `base`.
    public static func applyPatch(_ base: TautValue, patch: String) throws -> TautValue {
        try TautPatch.applyPatch(base, patch: patch)
    }

    // MARK: - Lossless JSON Data Bridge (for Swift Codable / Dual-Read Archive Workflows)

    /// Converts UTF-8 JSON `Data` (e.g. from `JSONEncoder`) into Canonical TAUT UTF-8 `Data`.
    public static func fromJSONData(_ jsonData: Data, options: StringifyOptions = .init()) throws -> Data {
        let value = try TautValue.fromJSONData(jsonData)
        let taut = try stringify(value, options: options)
        return Data(taut.utf8)
    }

    /// Converts Canonical/Core TAUT UTF-8 `Data` back into lossless JSON `Data` (for `JSONDecoder`).
    public static func toJSONData(_ tautData: Data, prettyPrinted: Bool = false) throws -> Data {
        guard let text = String(data: tautData, encoding: .utf8) else {
            throw TautError(
                code: .unexpectedToken,
                message: "Input TAUT data is not valid UTF-8",
                offset: 0,
                line: 1,
                column: 1
            )
        }
        let value = try parseCore(text)
        return try value.toJSONData(prettyPrinted: prettyPrinted)
    }

    /// Dual-read helper for seamless migration: if `data` starts with `{` or `[` (legacy JSON),
    /// returns it as-is; otherwise parses it as TAUT Core and returns lossless JSON `Data`.
    public static func decodeDualJSONData(_ data: Data) throws -> Data {
        for byte in data {
            if byte == 0x20 || byte == 0x09 || byte == 0x0A || byte == 0x0D {
                continue
            }
            if byte == 0x7B || byte == 0x5B { // '{' or '['
                return data
            }
            break
        }
        return try toJSONData(data)
    }
}
