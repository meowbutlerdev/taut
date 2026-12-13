import Foundation

internal enum TautSerializer {
    private static let reservedWords: Set<String> = ["true", "false", "null"]
    private static let minInlineObjectPathLen = 16

    private static func isIdentStart(_ b: UInt8) -> Bool {
        (b >= 65 && b <= 90) || (b >= 97 && b <= 122) || b == 95
    }

    private static func isKeyCont(_ b: UInt8) -> Bool {
        isIdentStart(b) || (b >= 48 && b <= 57) || b == 45
    }

    private static func isValCont(_ b: UInt8) -> Bool {
        isKeyCont(b) || b == 46 || b == 47 || b == 58
    }

    private static func isBareKey(_ s: String) -> Bool {
        let utf8 = Array(s.utf8)
        guard !utf8.isEmpty, isIdentStart(utf8[0]) else { return false }
        for i in 1..<utf8.count where !isKeyCont(utf8[i]) {
            return false
        }
        return !reservedWords.contains(s)
    }

    private static func isBareValue(_ s: String) -> Bool {
        let utf8 = Array(s.utf8)
        guard !utf8.isEmpty, isIdentStart(utf8[0]) else { return false }
        for i in 1..<utf8.count where !isValCont(utf8[i]) {
            return false
        }
        return !reservedWords.contains(s)
    }

    private static func canUseMultiline(_ s: String) -> Bool {
        var hasLF = false
        for b in s.utf8 {
            if b == 10 {
                hasLF = true
            } else if b == 13 {
                return false
            } else if b < 0x20 && b != 9 {
                return false
            }
        }
        return hasLF
    }

    private static func formatKey(_ key: String) -> String {
        isBareKey(key) ? key : TautFormatting.quoteString(key)
    }

    private static func formatMultiline(_ s: String) -> String {
        let lines = s.split(separator: "\n", omittingEmptySubsequences: false)
        return "|\n" + lines.map { "|\($0)" }.joined(separator: "\n") + "\n"
    }

    private static func formatScalarValue(_ v: TautValue, dict: [String: String]) throws -> String {
        switch v {
        case .null:
            return "null"
        case .bool(let b):
            return b ? "true" : "false"
        case .number(let n):
            return try TautFormatting.formatNumber(n)
        case .string(let s):
            if let alias = dict[s] {
                return "$\(alias)"
            }
            return isBareValue(s) ? s : TautFormatting.quoteString(s)
        case .array(let arr):
            if arr.isEmpty { return "[]" }
            let parts = try arr.map { try formatScalarValue($0, dict: dict) }
            return "[\(parts.joined(separator: " "))]"
        case .object(let obj):
            let keys = obj.keys.sorted(by: TautFormatting.compareCodepoint)
            if keys.isEmpty { return "{}" }
            let parts = try keys.map { k in
                "\(formatKey(k)) \(try formatScalarValue(obj[k]!, dict: dict))"
            }
            return "{\(parts.joined(separator: " "))}"
        case .blobRef(let ref):
            var out = "&\(ref.scheme):\(ref.id)"
            let pKeys = ref.params.keys.sorted(by: TautFormatting.compareCodepoint)
            for k in pKeys {
                out += ";\(k)=\(ref.params[k]!)"
            }
            return out
        }
    }

    private static func isCompactInlineValue(_ v: TautValue) -> Bool {
        switch v {
        case .null, .bool, .number:
            return true
        case .string(let s):
            return !canUseMultiline(s)
        case .array(let arr):
            return arr.allSatisfy { el in
                switch el {
                case .null, .bool, .number: return true
                case .string(let s): return !canUseMultiline(s)
                default: return false
                }
            }
        case .object(let obj):
            if obj.count > 4 { return false }
            return obj.values.allSatisfy { child in
                switch child {
                case .null, .bool, .number: return true
                case .string(let s): return !canUseMultiline(s)
                default: return false
                }
            }
        case .blobRef:
            return true
        }
    }

    private static func extractObjectArray(_ arr: [TautValue]) -> [[String: TautValue]]? {
        guard !arr.isEmpty else { return nil }
        var result: [[String: TautValue]] = []
        result.reserveCapacity(arr.count)
        for el in arr {
            guard case .object(let obj) = el else { return nil }
            result.append(obj)
        }
        return result
    }

    private static func isTableEligible(_ arr: [TautValue]) -> [[String: TautValue]]? {
        guard arr.count >= 2, let objs = extractObjectArray(arr) else { return nil }
        var colSet: Set<String> = []
        for obj in objs {
            if obj.isEmpty { return nil }
            for (k, val) in obj {
                colSet.insert(k)
                if !isCompactInlineValue(val) {
                    return nil
                }
            }
        }
        return colSet.isEmpty ? nil : objs
    }

    private static func collectStringFrequencies(_ v: TautValue, counts: inout [String: Int]) throws {
        switch v {
        case .string(let s):
            if !canUseMultiline(s) {
                counts[s, default: 0] += 1
            }
        case .number(let n):
            guard n.isFinite else {
                throw TautError(
                    code: .invalidNumber,
                    message: "TAUT cannot serialize non-finite number: \(n)",
                    offset: 0,
                    line: 1,
                    column: 1
                )
            }
        case .array(let arr):
            for el in arr {
                try collectStringFrequencies(el, counts: &counts)
            }
        case .object(let obj):
            for val in obj.values {
                try collectStringFrequencies(val, counts: &counts)
            }
        case .null, .bool, .blobRef:
            break
        }
    }

    private static func selectInternedStrings(_ v: TautValue) throws -> TautHash.InternDictionary {
        var counts: [String: Int] = [:]
        try collectStringFrequencies(v, counts: &counts)

        var candidates: [String] = []
        for (s, freq) in counts where freq >= 2 {
            let bytes = TautHash.utf8ByteLength(s)
            if (bytes - 14) * freq > bytes + 18 {
                candidates.append(s)
            }
        }
        return TautHash.buildInternDictionary(candidates)
    }

    private static func emitEnvelope(_ meta: TautMeta, out: inout [String]) throws {
        if let v = meta.v {
            out.append("%v \(try TautFormatting.formatNumber(v))\n")
        }
        if let mode = meta.mode {
            out.append("%mode \(mode.rawValue)\n")
        }
        if let count = meta.count {
            for k in count.keys.sorted(by: TautFormatting.compareCodepoint) {
                out.append("%count \(k)=\(count[k]!)\n")
            }
        }
        if let schema = meta.schema {
            out.append("%schema \(TautFormatting.quoteString(schema))\n")
        }
        if let src = meta.src {
            out.append("%src \(TautFormatting.quoteString(src))\n")
        }
    }

    private static func emitTable(
        headerPrefix: String,
        rows: [[String: TautValue]],
        dict: [String: String],
        out: inout [String]
    ) throws {
        var colSet: Set<String> = []
        for r in rows {
            for k in r.keys { colSet.insert(k) }
        }
        let cols = colSet.sorted(by: TautFormatting.compareCodepoint)
        out.append("\(headerPrefix)[\(cols.map(formatKey).joined(separator: " "))]\n")

        for r in rows {
            var cells: [String] = []
            cells.reserveCapacity(cols.count)
            for col in cols {
                if let val = r[col] {
                    cells.append(try formatScalarValue(val, dict: dict))
                } else {
                    cells.append("~")
                }
            }
            out.append("\(cells.joined(separator: " "))\n")
        }
    }

    private static func shouldInlineCompactObject(_ val: [String: TautValue], childPath: String) -> Bool {
        childPath.count >= minInlineObjectPathLen && !val.isEmpty && isCompactInlineValue(.object(val))
    }

    private static func selectHybridTableColumns(
        _ arr: [[String: TautValue]],
        pathLen: Int
    ) -> [String]? {
        guard arr.count >= 2 else { return nil }
        var allKeys: Set<String> = []
        var freq: [String: Int] = [:]
        var allCompact: [String: Bool] = [:]

        for el in arr {
            for (k, v) in el {
                allKeys.insert(k)
                freq[k, default: 0] += 1
                if allCompact[k] != false {
                    allCompact[k] = isCompactInlineValue(v)
                }
            }
        }

        let minFreq = Int(ceil(Double(arr.count) * 0.5))
        var hoisted: [String] = []
        for k in allKeys {
            if allCompact[k] == true && (freq[k] ?? 0) >= minFreq {
                hoisted.append(k)
            }
        }
        guard hoisted.count >= 3 else { return nil }

        let colSet = Set(hoisted)
        var savedChars = 0
        var absentCount = 0
        var resumeCount = 0

        for i in 0..<arr.count {
            let el = arr[i]
            for k in hoisted {
                if el[k] != nil {
                    if i > 0 { savedChars += formatKey(k).count + 1 }
                } else {
                    absentCount += 1
                }
            }
            let hasTail = el.keys.contains { !colSet.contains($0) }
            if hasTail && i < arr.count - 1 {
                resumeCount += 1
            }
        }

        let overheadChars = resumeCount * (pathLen + 5) + absentCount * 2
        guard savedChars > overheadChars + 16 else { return nil }
        return hoisted.sorted(by: TautFormatting.compareCodepoint)
    }

    private static func emitHybridTable(
        headerPrefix: String,
        cursorPath: String,
        rows: [[String: TautValue]],
        cols: [String],
        dict: [String: String],
        out: inout [String]
    ) throws {
        let colSet = Set(cols)
        out.append("\(headerPrefix)[\(cols.map(formatKey).joined(separator: " "))]\n")
        var inTableMode = true

        for row in rows {
            if !inTableMode {
                out.append("\(headerPrefix)[+]\n")
                inTableMode = true
            }

            var cells: [String] = []
            cells.reserveCapacity(cols.count)
            for col in cols {
                if let val = row[col] {
                    cells.append(try formatScalarValue(val, dict: dict))
                } else {
                    cells.append("~")
                }
            }
            out.append("\(cells.joined(separator: " "))\n")

            let tailKeys = row.keys.filter { !colSet.contains($0) }.sorted(by: TautFormatting.compareCodepoint)
            if tailKeys.isEmpty { continue }

            var extraDirectKeys: [String] = []
            var sectionKeys: [String] = []

            for k in tailKeys {
                let val = row[k]!
                let childPath = "\(cursorPath).\(formatKey(k))"
                if case .object(let obj) = val, !obj.isEmpty, !shouldInlineCompactObject(obj, childPath: childPath) {
                    sectionKeys.append(k)
                } else if case .array(let arr) = val, extractObjectArray(arr) != nil {
                    sectionKeys.append(k)
                } else {
                    extraDirectKeys.append(k)
                }
            }

            if !extraDirectKeys.isEmpty {
                out.append("\(headerPrefix)[.]\n")
                for k in extraDirectKeys {
                    let val = row[k]!
                    if case .string(let s) = val, canUseMultiline(s) {
                        out.append("\(formatKey(k)) \(formatMultiline(s))")
                    } else {
                        out.append("\(formatKey(k)) \(try formatScalarValue(val, dict: dict))\n")
                    }
                }
                inTableMode = false
            }

            if !sectionKeys.isEmpty {
                for k in sectionKeys {
                    let val = row[k]!
                    let childPath = "\(cursorPath).\(formatKey(k))"
                    if case .object(let obj) = val {
                        try emitObjectBody(obj, pathPrefix: childPath, dict: dict, out: &out)
                    } else if case .array(let arr) = val, let tableRows = isTableEligible(arr) {
                        try emitTable(headerPrefix: "@\(childPath)", rows: tableRows, dict: dict, out: &out)
                    } else if case .array(let arr) = val, let objRows = extractObjectArray(arr) {
                        if let subCols = selectHybridTableColumns(objRows, pathLen: childPath.count) {
                            try emitHybridTable(
                                headerPrefix: "@\(childPath)",
                                cursorPath: "\(childPath)[]",
                                rows: objRows,
                                cols: subCols,
                                dict: dict,
                                out: &out
                            )
                        } else {
                            for subElem in objRows {
                                out.append("@\(childPath)[]\n")
                                try emitCursorElement(subElem, cursorPath: "\(childPath)[]", dict: dict, out: &out)
                            }
                        }
                    }
                }
                inTableMode = false
            }
        }
    }

    private static func emitObjectBody(
        _ obj: [String: TautValue],
        pathPrefix: String,
        dict: [String: String],
        out: inout [String]
    ) throws {
        let keys = obj.keys.sorted(by: TautFormatting.compareCodepoint)
        var directKeys: [String] = []
        var sectionKeys: [String] = []
        var inlinableCompactKeys: [String] = []

        for k in keys {
            let val = obj[k]!
            let seg = formatKey(k)
            let childPath = pathPrefix.isEmpty ? seg : "\(pathPrefix).\(seg)"
            if case .object(let childObj) = val, !childObj.isEmpty {
                if shouldInlineCompactObject(childObj, childPath: childPath) {
                    inlinableCompactKeys.append(k)
                } else {
                    sectionKeys.append(k)
                }
            } else if case .array(let arr) = val, extractObjectArray(arr) != nil {
                sectionKeys.append(k)
            } else {
                directKeys.append(k)
            }
        }

        let canInlineChildren = pathPrefix.isEmpty || !directKeys.isEmpty || inlinableCompactKeys.count >= 2
        if canInlineChildren {
            directKeys.append(contentsOf: inlinableCompactKeys)
            if !inlinableCompactKeys.isEmpty {
                directKeys.sort(by: TautFormatting.compareCodepoint)
            }
        } else {
            sectionKeys.append(contentsOf: inlinableCompactKeys)
            if !inlinableCompactKeys.isEmpty {
                sectionKeys.sort(by: TautFormatting.compareCodepoint)
            }
        }

        if !pathPrefix.isEmpty && !directKeys.isEmpty {
            out.append("@\(pathPrefix)\n")
        }

        for k in directKeys {
            let val = obj[k]!
            if case .string(let s) = val, canUseMultiline(s) {
                out.append("\(formatKey(k)) \(formatMultiline(s))")
            } else {
                out.append("\(formatKey(k)) \(try formatScalarValue(val, dict: dict))\n")
            }
        }

        for k in sectionKeys {
            let val = obj[k]!
            let seg = formatKey(k)
            let childPath = pathPrefix.isEmpty ? seg : "\(pathPrefix).\(seg)"

            if case .object(let childObj) = val {
                try emitObjectBody(childObj, pathPrefix: childPath, dict: dict, out: &out)
            } else if case .array(let arr) = val, let tableRows = isTableEligible(arr) {
                try emitTable(headerPrefix: "@\(childPath)", rows: tableRows, dict: dict, out: &out)
            } else if case .array(let arr) = val, let objRows = extractObjectArray(arr) {
                if let hybridCols = selectHybridTableColumns(objRows, pathLen: childPath.count) {
                    try emitHybridTable(
                        headerPrefix: "@\(childPath)",
                        cursorPath: "\(childPath)[]",
                        rows: objRows,
                        cols: hybridCols,
                        dict: dict,
                        out: &out
                    )
                } else {
                    for elem in objRows {
                        out.append("@\(childPath)[]\n")
                        try emitCursorElement(elem, cursorPath: "\(childPath)[]", dict: dict, out: &out)
                    }
                }
            }
        }
    }

    private static func emitCursorElement(
        _ elem: [String: TautValue],
        cursorPath: String,
        dict: [String: String],
        out: inout [String]
    ) throws {
        let keys = elem.keys.sorted(by: TautFormatting.compareCodepoint)
        var directKeys: [String] = []
        var sectionKeys: [String] = []

        for k in keys {
            let val = elem[k]!
            let childPath = "\(cursorPath).\(formatKey(k))"
            if case .object(let childObj) = val, !childObj.isEmpty, !shouldInlineCompactObject(childObj, childPath: childPath) {
                sectionKeys.append(k)
            } else if case .array(let arr) = val, extractObjectArray(arr) != nil {
                sectionKeys.append(k)
            } else {
                directKeys.append(k)
            }
        }

        for k in directKeys {
            let val = elem[k]!
            if case .string(let s) = val, canUseMultiline(s) {
                out.append("\(formatKey(k)) \(formatMultiline(s))")
            } else {
                out.append("\(formatKey(k)) \(try formatScalarValue(val, dict: dict))\n")
            }
        }

        for k in sectionKeys {
            let val = elem[k]!
            let childPath = "\(cursorPath).\(formatKey(k))"
            if case .object(let childObj) = val {
                try emitObjectBody(childObj, pathPrefix: childPath, dict: dict, out: &out)
            } else if case .array(let arr) = val, let tableRows = isTableEligible(arr) {
                try emitTable(headerPrefix: "@\(childPath)", rows: tableRows, dict: dict, out: &out)
            } else if case .array(let arr) = val, let objRows = extractObjectArray(arr) {
                if let hybridCols = selectHybridTableColumns(objRows, pathLen: childPath.count) {
                    try emitHybridTable(
                        headerPrefix: "@\(childPath)",
                        cursorPath: "\(childPath)[]",
                        rows: objRows,
                        cols: hybridCols,
                        dict: dict,
                        out: &out
                    )
                } else {
                    for subElem in objRows {
                        out.append("@\(childPath)[]\n")
                        try emitCursorElement(subElem, cursorPath: "\(childPath)[]", dict: dict, out: &out)
                    }
                }
            }
        }
    }

    static func stringify(_ value: TautValue, options: StringifyOptions = .init()) throws -> String {
        let internDict = options.intern
            ? try selectInternedStrings(value)
            : TautHash.InternDictionary(stringToId: [:], entries: [])

        var out: [String] = []
        if let meta = options.meta {
            try emitEnvelope(meta, out: &out)
        }
        for entry in internDict.entries {
            out.append("$\(entry.id) \(TautFormatting.quoteString(entry.value))\n")
        }

        switch value {
        case .object(let obj):
            if obj.isEmpty {
                out.append("@= {}\n")
            } else {
                try emitObjectBody(obj, pathPrefix: "", dict: internDict.stringToId, out: &out)
            }
        case .array(let arr):
            if arr.isEmpty {
                out.append("@= []\n")
            } else if let tableRows = isTableEligible(arr) {
                try emitTable(headerPrefix: "@", rows: tableRows, dict: internDict.stringToId, out: &out)
            } else if let objRows = extractObjectArray(arr) {
                if let hybridCols = selectHybridTableColumns(objRows, pathLen: 0) {
                    try emitHybridTable(
                        headerPrefix: "@",
                        cursorPath: "[]",
                        rows: objRows,
                        cols: hybridCols,
                        dict: internDict.stringToId,
                        out: &out
                    )
                } else {
                    for elem in objRows {
                        out.append("@[]\n")
                        try emitCursorElement(elem, cursorPath: "[]", dict: internDict.stringToId, out: &out)
                    }
                }
            } else {
                out.append("@= \(try formatScalarValue(value, dict: internDict.stringToId))\n")
            }
        case .string(let s) where canUseMultiline(s):
            out.append("@= \(formatMultiline(s))")
        default:
            out.append("@= \(try formatScalarValue(value, dict: internDict.stringToId))\n")
        }

        out.append("@.\n")
        return out.joined()
    }
}
