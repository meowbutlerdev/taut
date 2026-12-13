import Foundation

public struct TautBlobRef: Equatable, Sendable {
    public let scheme: String
    public let id: String
    public let params: [String: String]

    public init(scheme: String, id: String, params: [String: String] = [:]) {
        self.scheme = scheme
        self.id = id
        self.params = params
    }
}

public indirect enum TautValue: Equatable, Sendable {
    case null
    case bool(Bool)
    case number(Double)
    case string(String)
    case array([TautValue])
    case object([String: TautValue])
    case blobRef(TautBlobRef)

    public var isPrimitive: Bool {
        switch self {
        case .null, .bool, .number, .string:
            return true
        case .array, .object, .blobRef:
            return false
        }
    }

    public var isPlainObject: Bool {
        if case .object = self { return true }
        return false
    }

    public var isArray: Bool {
        if case .array = self { return true }
        return false
    }

    public var isBlobRef: Bool {
        if case .blobRef = self { return true }
        return false
    }
}

public enum TautTypeCode: Character, Equatable, Sendable {
    case integer = "i"
    case number = "n"
    case string = "s"
    case boolean = "b"
    case array = "a"
    case object = "o"
}

public struct TautColumnDef: Equatable, Sendable {
    public let name: String
    public let isPrimaryKey: Bool
    public let typeCode: TautTypeCode?
    public let nullable: Bool

    public init(
        name: String,
        isPrimaryKey: Bool = false,
        typeCode: TautTypeCode? = nil,
        nullable: Bool = false
    ) {
        self.name = name
        self.isPrimaryKey = isPrimaryKey
        self.typeCode = typeCode
        self.nullable = nullable
    }
}

public enum TautMode: String, Equatable, Sendable {
    case full
    case patch
}

public struct TautMeta: Equatable, Sendable {
    public var v: Double?
    public var mode: TautMode?
    public var count: [String: Int]?
    public var schema: String?
    public var src: String?
    public var extra: [String: TautValue]

    public init(
        v: Double? = nil,
        mode: TautMode? = nil,
        count: [String: Int]? = nil,
        schema: String? = nil,
        src: String? = nil,
        extra: [String: TautValue] = [:]
    ) {
        self.v = v
        self.mode = mode
        self.count = count
        self.schema = schema
        self.src = src
        self.extra = extra
    }
}

public struct ParseOptions: Sendable {
    public let coreOnly: Bool

    public init(coreOnly: Bool = false) {
        self.coreOnly = coreOnly
    }
}

public struct ParseResult: Equatable, Sendable {
    public let data: TautValue
    public let meta: TautMeta
    public let truncated: Bool
    public let warnings: [String]
}

public struct RecoveryResult: Equatable, Sendable {
    public let value: TautValue?
    public let meta: TautMeta
    public let truncated: Bool
    public let truncatedAt: Int?
    public let activeSection: String?
    public let error: TautError?
}

public struct StringifyOptions: Sendable {
    public let intern: Bool
    public let meta: TautMeta?

    public init(intern: Bool = true, meta: TautMeta? = nil) {
        self.intern = intern
        self.meta = meta
    }
}

// MARK: - Shared Formatting Helpers

internal enum TautFormatting {
    static func compareCodepoint(_ a: String, _ b: String) -> Bool {
        a.utf16.lexicographicallyPrecedes(b.utf16)
    }

    static func formatNumber(_ n: Double) throws -> String {
        guard n.isFinite else {
            throw TautError(
                code: .invalidNumber,
                message: "TAUT cannot serialize non-finite number: \(n)",
                offset: 0,
                line: 1,
                column: 1
            )
        }
        if n == 0 {
            return "0"
        }
        if n.rounded(.towardZero) == n && abs(n) < 9_007_199_254_740_992.0 {
            return String(Int64(n))
        }
        let raw = String(n)
        // Normalize Swift's "1e-07" / "1e+07" to JS/JSON canonical "1e-7" / "1e+7"
        if let eIdx = raw.firstIndex(where: { $0 == "e" || $0 == "E" }) {
            let mantissa = raw[..<eIdx]
            var exp = raw[raw.index(after: eIdx)...]
            var sign = ""
            if exp.first == "+" || exp.first == "-" {
                sign = String(exp.removeFirst())
            }
            while exp.count > 1 && exp.first == "0" {
                exp.removeFirst()
            }
            return "\(mantissa)e\(sign)\(exp)"
        }
        return raw
    }

    static func quoteString(_ s: String) -> String {
        var out = "\""
        out.reserveCapacity(s.count + 2)
        for scalar in s.unicodeScalars {
            switch scalar.value {
            case 0x22: out += "\\\""
            case 0x5C: out += "\\\\"
            case 0x08: out += "\\b"
            case 0x0C: out += "\\f"
            case 0x0A: out += "\\n"
            case 0x0D: out += "\\r"
            case 0x09: out += "\\t"
            case 0x00..<0x20:
                let hex = String(scalar.value, radix: 16, uppercase: false)
                out += "\\u" + String(repeating: "0", count: 4 - hex.count) + hex
            default:
                out.unicodeScalars.append(scalar)
            }
        }
        out += "\""
        return out
    }
}

// MARK: - Pure-Swift RFC 8259 JSON Bridge (Zero NSNumber/Bool Conflation)

public extension TautValue {
    static func fromJSONData(_ data: Data) throws -> TautValue {
        guard let text = String(data: data, encoding: .utf8) else {
            throw TautError(
                code: .invalidJson,
                message: "Input JSON data is not valid UTF-8",
                offset: 0,
                line: 1,
                column: 1
            )
        }
        return try fromJSONString(text)
    }

    static func fromJSONString(_ json: String) throws -> TautValue {
        var parser = StrictJSONParser(json)
        return try parser.parseDocument()
    }

    func toJSONString(prettyPrinted: Bool = false) throws -> String {
        var out = ""
        try writeJSON(to: &out, pretty: prettyPrinted, indent: 0)
        return out
    }

    func toJSONData(prettyPrinted: Bool = false) throws -> Data {
        let str = try toJSONString(prettyPrinted: prettyPrinted)
        return Data(str.utf8)
    }

    private func writeJSON(to out: inout String, pretty: Bool, indent: Int) throws {
        switch self {
        case .null:
            out += "null"
        case .bool(let b):
            out += b ? "true" : "false"
        case .number(let n):
            out += try TautFormatting.formatNumber(n)
        case .string(let s):
            out += TautFormatting.quoteString(s)
        case .array(let arr):
            if arr.isEmpty {
                out += "[]"
                return
            }
            out += "["
            if pretty { out += "\n" }
            let childPad = pretty ? String(repeating: " ", count: indent + 2) : ""
            for (idx, item) in arr.enumerated() {
                if pretty { out += childPad }
                try item.writeJSON(to: &out, pretty: pretty, indent: indent + 2)
                if idx + 1 < arr.count { out += "," }
                if pretty { out += "\n" }
            }
            if pretty { out += String(repeating: " ", count: indent) }
            out += "]"
        case .object(let dict):
            if dict.isEmpty {
                out += "{}"
                return
            }
            let keys = dict.keys.sorted(by: TautFormatting.compareCodepoint)
            out += "{"
            if pretty { out += "\n" }
            let childPad = pretty ? String(repeating: " ", count: indent + 2) : ""
            for (idx, key) in keys.enumerated() {
                if pretty { out += childPad }
                out += TautFormatting.quoteString(key)
                out += pretty ? ": " : ":"
                try dict[key]!.writeJSON(to: &out, pretty: pretty, indent: indent + 2)
                if idx + 1 < keys.count { out += "," }
                if pretty { out += "\n" }
            }
            if pretty { out += String(repeating: " ", count: indent) }
            out += "}"
        case .blobRef(let ref):
            let map: [String: TautValue] = [
                "kind": .string("blob_ref"),
                "scheme": .string(ref.scheme),
                "id": .string(ref.id),
                "params": .object(ref.params.mapValues { .string($0) }),
            ]
            try TautValue.object(map).writeJSON(to: &out, pretty: pretty, indent: indent)
            _ = map
        }
    }
}

private struct StrictJSONParser {
    private let bytes: [UInt8]
    private var pos: Int = 0

    init(_ text: String) {
        self.bytes = Array(text.utf8)
    }

    mutating func parseDocument() throws -> TautValue {
        skipWs()
        let val = try parseValue()
        skipWs()
        if pos < bytes.count {
            throw TautError(
                code: .invalidJson,
                message: "Unexpected trailing characters in JSON",
                offset: pos,
                line: 1,
                column: pos + 1
            )
        }
        return val
    }

    private mutating func skipWs() {
        while pos < bytes.count {
            switch bytes[pos] {
            case 0x20, 0x09, 0x0A, 0x0D:
                pos += 1
            default:
                return
            }
        }
    }

    private mutating func parseValue() throws -> TautValue {
        guard pos < bytes.count else {
            throw TautError(code: .invalidJson, message: "Unexpected EOF in JSON", offset: pos, line: 1, column: pos + 1)
        }
        switch bytes[pos] {
        case 0x7B: return try parseObject() // {
        case 0x5B: return try parseArray()  // [
        case 0x22: return .string(try parseString()) // "
        case 0x74: // true
            try expectLiteral("true")
            return .bool(true)
        case 0x66: // false
            try expectLiteral("false")
            return .bool(false)
        case 0x6E: // null
            try expectLiteral("null")
            return .null
        case 0x2D, 0x30...0x39:
            return .number(try parseNumber())
        default:
            throw TautError(code: .invalidJson, message: "Unexpected JSON token", offset: pos, line: 1, column: pos + 1)
        }
    }

    private mutating func expectLiteral(_ lit: String) throws {
        let litBytes = Array(lit.utf8)
        guard pos + litBytes.count <= bytes.count else {
            throw TautError(code: .invalidJson, message: "Expected '\(lit)'", offset: pos, line: 1, column: pos + 1)
        }
        for i in 0..<litBytes.count {
            if bytes[pos + i] != litBytes[i] {
                throw TautError(code: .invalidJson, message: "Expected '\(lit)'", offset: pos, line: 1, column: pos + 1)
            }
        }
        pos += litBytes.count
    }

    private mutating func parseObject() throws -> TautValue {
        pos += 1 // '{'
        skipWs()
        var obj: [String: TautValue] = [:]
        if pos < bytes.count && bytes[pos] == 0x7D {
            pos += 1
            return .object(obj)
        }
        while true {
            skipWs()
            guard pos < bytes.count && bytes[pos] == 0x22 else {
                throw TautError(code: .invalidJson, message: "Expected JSON string key", offset: pos, line: 1, column: pos + 1)
            }
            let key = try parseString()
            skipWs()
            guard pos < bytes.count && bytes[pos] == 0x3A else {
                throw TautError(code: .invalidJson, message: "Expected ':' in JSON object", offset: pos, line: 1, column: pos + 1)
            }
            pos += 1
            skipWs()
            obj[key] = try parseValue()
            skipWs()
            guard pos < bytes.count else {
                throw TautError(code: .invalidJson, message: "Unterminated JSON object", offset: pos, line: 1, column: pos + 1)
            }
            if bytes[pos] == 0x7D {
                pos += 1
                return .object(obj)
            }
            guard bytes[pos] == 0x2C else {
                throw TautError(code: .invalidJson, message: "Expected ',' or '}' in JSON object", offset: pos, line: 1, column: pos + 1)
            }
            pos += 1
        }
    }

    private mutating func parseArray() throws -> TautValue {
        pos += 1 // '['
        skipWs()
        var arr: [TautValue] = []
        if pos < bytes.count && bytes[pos] == 0x5D {
            pos += 1
            return .array(arr)
        }
        while true {
            skipWs()
            arr.append(try parseValue())
            skipWs()
            guard pos < bytes.count else {
                throw TautError(code: .invalidJson, message: "Unterminated JSON array", offset: pos, line: 1, column: pos + 1)
            }
            if bytes[pos] == 0x5D {
                pos += 1
                return .array(arr)
            }
            guard bytes[pos] == 0x2C else {
                throw TautError(code: .invalidJson, message: "Expected ',' or ']' in JSON array", offset: pos, line: 1, column: pos + 1)
            }
            pos += 1
        }
    }

    private mutating func parseString() throws -> String {
        pos += 1 // '"'
        var outBytes: [UInt8] = []
        while pos < bytes.count {
            let b = bytes[pos]
            if b == 0x22 {
                pos += 1
                guard let s = String(bytes: outBytes, encoding: .utf8) else {
                    throw TautError(code: .invalidJson, message: "Invalid UTF-8 in JSON string", offset: pos, line: 1, column: pos + 1)
                }
                return s
            }
            if b == 0x5C {
                pos += 1
                guard pos < bytes.count else {
                    throw TautError(code: .invalidJson, message: "Unterminated JSON escape", offset: pos, line: 1, column: pos + 1)
                }
                let esc = bytes[pos]
                pos += 1
                switch esc {
                case 0x22: outBytes.append(0x22)
                case 0x5C: outBytes.append(0x5C)
                case 0x2F: outBytes.append(0x2F)
                case 0x62: outBytes.append(0x08)
                case 0x66: outBytes.append(0x0C)
                case 0x6E: outBytes.append(0x0A)
                case 0x72: outBytes.append(0x0D)
                case 0x74: outBytes.append(0x09)
                case 0x75:
                    let codeUnit = try readHex4()
                    if (0xD800...0xDBFF).contains(codeUnit) {
                        guard pos + 6 <= bytes.count && bytes[pos] == 0x5C && bytes[pos + 1] == 0x75 else {
                            throw TautError(code: .invalidJson, message: "Lone high surrogate in JSON string", offset: pos, line: 1, column: pos + 1)
                        }
                        pos += 2
                        let low = try readHex4()
                        guard (0xDC00...0xDFFF).contains(low) else {
                            throw TautError(code: .invalidJson, message: "Invalid low surrogate in JSON string", offset: pos, line: 1, column: pos + 1)
                        }
                        let scalarVal = 0x10000 + ((UInt32(codeUnit) - 0xD800) << 10) + (UInt32(low) - 0xDC00)
                        if let scalar = UnicodeScalar(scalarVal) {
                            outBytes.append(contentsOf: String(scalar).utf8)
                        }
                    } else if let scalar = UnicodeScalar(codeUnit) {
                        outBytes.append(contentsOf: String(scalar).utf8)
                    } else {
                        throw TautError(code: .invalidJson, message: "Invalid unicode scalar in JSON string", offset: pos, line: 1, column: pos + 1)
                    }
                default:
                    throw TautError(code: .invalidJson, message: "Invalid JSON escape", offset: pos, line: 1, column: pos + 1)
                }
            } else if b < 0x20 {
                throw TautError(code: .invalidJson, message: "Unescaped control char in JSON string", offset: pos, line: 1, column: pos + 1)
            } else {
                outBytes.append(b)
                pos += 1
            }
        }
        throw TautError(code: .invalidJson, message: "Unterminated JSON string", offset: pos, line: 1, column: pos + 1)
    }

    private mutating func readHex4() throws -> UInt16 {
        guard pos + 4 <= bytes.count else {
            throw TautError(code: .invalidJson, message: "Incomplete \\uXXXX escape", offset: pos, line: 1, column: pos + 1)
        }
        var value: UInt16 = 0
        for _ in 0..<4 {
            let b = bytes[pos]
            pos += 1
            let digit: UInt16
            switch b {
            case 0x30...0x39: digit = UInt16(b - 0x30)
            case 0x41...0x46: digit = UInt16(b - 0x41 + 10)
            case 0x61...0x66: digit = UInt16(b - 0x61 + 10)
            default:
                throw TautError(code: .invalidJson, message: "Invalid hex digit in \\uXXXX", offset: pos, line: 1, column: pos + 1)
            }
            value = (value << 4) | digit
        }
        return value
    }

    private mutating func parseNumber() throws -> Double {
        let start = pos
        if pos < bytes.count && bytes[pos] == 0x2D { pos += 1 }
        guard pos < bytes.count else {
            throw TautError(code: .invalidJson, message: "Invalid JSON number", offset: pos, line: 1, column: pos + 1)
        }
        if bytes[pos] == 0x30 {
            pos += 1
        } else if (0x31...0x39).contains(bytes[pos]) {
            pos += 1
            while pos < bytes.count && (0x30...0x39).contains(bytes[pos]) { pos += 1 }
        } else {
            throw TautError(code: .invalidJson, message: "Invalid JSON number", offset: pos, line: 1, column: pos + 1)
        }
        if pos < bytes.count && bytes[pos] == 0x2E {
            pos += 1
            guard pos < bytes.count && (0x30...0x39).contains(bytes[pos]) else {
                throw TautError(code: .invalidJson, message: "Invalid JSON fraction", offset: pos, line: 1, column: pos + 1)
            }
            while pos < bytes.count && (0x30...0x39).contains(bytes[pos]) { pos += 1 }
        }
        if pos < bytes.count && (bytes[pos] == 0x65 || bytes[pos] == 0x45) {
            pos += 1
            if pos < bytes.count && (bytes[pos] == 0x2B || bytes[pos] == 0x2D) { pos += 1 }
            guard pos < bytes.count && (0x30...0x39).contains(bytes[pos]) else {
                throw TautError(code: .invalidJson, message: "Invalid JSON exponent", offset: pos, line: 1, column: pos + 1)
            }
            while pos < bytes.count && (0x30...0x39).contains(bytes[pos]) { pos += 1 }
        }
        let raw = String(bytes: bytes[start..<pos], encoding: .utf8) ?? ""
        guard let num = Double(raw), num.isFinite else {
            throw TautError(code: .invalidJson, message: "Non-finite JSON number: \(raw)", offset: start, line: 1, column: start + 1)
        }
        return num == 0 ? 0.0 : num
    }
}
