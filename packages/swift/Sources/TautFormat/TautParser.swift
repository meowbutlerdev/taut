import Foundation

internal struct PathSegment: Equatable {
    let key: String
    let cursor: Bool
}

internal enum CellValue {
    case absent
    case value(TautValue)
}

internal enum PatchOp {
    case setKv(path: [PathSegment], key: String, value: TautValue)
    case delKey(path: [PathSegment], key: String)
    case delSection(path: [PathSegment])
    case upsertRow(path: [PathSegment], columns: [TautColumnDef], cells: [CellValue])
    case delRow(path: [PathSegment], pkColumns: [String], pkValues: [TautValue])
}

internal struct InternalParseOutput {
    let value: TautValue?
    let meta: TautMeta
    let truncated: Bool
    let truncatedAt: Int?
    let activeSection: String?
    let warnings: [String]
    let patchOps: [PatchOp]
    let error: TautError?
}

// Reference-backed mutable AST nodes so activeObject / activeTable / tableSchemas
// preserve exact reference semantics during parsing before freezing to TautValue.
private final class MutableObject {
    var map: [String: MutableValue] = [:]
}

private final class MutableArray {
    var items: [MutableValue] = []
}

private enum MutableValue {
    case scalar(TautValue)
    case object(MutableObject)
    case array(MutableArray)

    func freeze() -> TautValue {
        switch self {
        case .scalar(let v):
            return v
        case .object(let obj):
            var out: [String: TautValue] = [:]
            out.reserveCapacity(obj.map.count)
            for (k, v) in obj.map {
                out[k] = v.freeze()
            }
            return .object(out)
        case .array(let arr):
            return .array(arr.items.map { $0.freeze() })
        }
    }
}

private func isIdentStart(_ ch: Int) -> Bool {
    (ch >= 65 && ch <= 90) || (ch >= 97 && ch <= 122) || ch == 95
}

private func isKeyCont(_ ch: Int) -> Bool {
    isIdentStart(ch) || (ch >= 48 && ch <= 57) || ch == 45
}

private func isValCont(_ ch: Int) -> Bool {
    isKeyCont(ch) || ch == 46 || ch == 47 || ch == 58
}

private func isBlobIdChar(_ ch: Int) -> Bool {
    isKeyCont(ch) || ch == 46 || ch == 47
}

private func isBase36Lower(_ ch: Int) -> Bool {
    (ch >= 48 && ch <= 57) || (ch >= 97 && ch <= 122)
}

private func isDigit(_ ch: Int) -> Bool {
    ch >= 48 && ch <= 57
}

private func isHws(_ ch: Int) -> Bool {
    ch == 32 || ch == 9
}

private func isLineEnd(_ ch: Int) -> Bool {
    ch == 10 || ch == 13
}

private func formatPathLabel(_ segs: [PathSegment]) -> String {
    segs.map { "\($0.key)\($0.cursor ? "[]" : "")" }.joined(separator: ".")
}

private func validateTypeHint(_ col: TautColumnDef, _ val: CellValue) -> Bool {
    guard let tc = col.typeCode else { return true }
    switch val {
    case .absent:
        return col.nullable
    case .value(let v):
        if case .null = v { return col.nullable }
        switch tc {
        case .integer:
            if case .number(let n) = v { return n.isFinite && n.rounded(.towardZero) == n }
            return false
        case .number:
            if case .number(let n) = v { return n.isFinite }
            return false
        case .string:
            if case .string = v { return true }
            return false
        case .boolean:
            if case .bool = v { return true }
            return false
        case .array:
            if case .array = v { return true }
            return false
        case .object:
            if case .object = v { return true }
            return false
        }
    }
}

private let maxNestingDepth = 128

private final class Scanner {
    private let bytes: [UInt8]
    private let len: Int
    private let coreOnly: Bool
    private let recoverMode: Bool

    private var pos = 0
    private var line = 1
    private var col = 1
    private var inlineDepth = 0

    private var meta = TautMeta()
    private var dict: [String: String] = [:]
    private var warnings: [String] = []
    private var patchOps: [PatchOp] = []
    private var explicitlyOpened: Set<ObjectIdentifier> = []
    private var tableSchemas: [ObjectIdentifier: [TautColumnDef]] = [:]

    private enum RootKind { case none, object, array, scalar }
    private var rootValue: MutableValue? = nil
    private var hasRootValue = false
    private var rootKind: RootKind = .none

    private enum Phase { case envelope, dict, body, eof }
    private enum Mode { case object, table }
    private var phase: Phase = .envelope
    private var mode: Mode = .object
    private var activeObject: MutableObject? = nil
    private var activeTable: MutableArray? = nil
    private var activeColumns: [TautColumnDef] = []
    private var activePath: [PathSegment] = []
    private var activeSection: String? = nil

    init(_ src: String, coreOnly: Bool, recoverMode: Bool) {
        self.bytes = Array(src.utf8)
        self.len = self.bytes.count
        self.coreOnly = coreOnly
        self.recoverMode = recoverMode
    }

    private var isPatchMode: Bool {
        meta.mode == .patch
    }

    private func fail(_ code: TautErrorCode, _ message: String) throws -> Never {
        throw TautError(code: code, message: message, offset: pos, line: line, column: col)
    }

    private func peek() -> Int {
        pos < len ? Int(bytes[pos]) : -1
    }

    private func peekAt(_ index: Int) -> Int {
        index < len ? Int(bytes[index]) : -1
    }

    @discardableResult
    private func advance() -> Int {
        let ch = Int(bytes[pos])
        pos += 1
        if ch == 10 {
            line += 1
            col = 1
        } else {
            col += 1
        }
        return ch
    }

    private func sliceString(_ start: Int, _ end: Int) -> String {
        String(decoding: bytes[start..<end], as: UTF8.self)
    }

    private func skipHws() {
        while pos < len && isHws(Int(bytes[pos])) {
            advance()
        }
    }

    @discardableResult
    private func consumeLineEnd() throws -> Bool {
        skipHws()
        if pos >= len { return false }
        let ch = Int(bytes[pos])
        if ch == 13 {
            advance()
            if pos < len && bytes[pos] == 10 {
                advance()
            }
            return true
        }
        if ch == 10 {
            advance()
            return true
        }
        try fail(.unexpectedToken, "Expected end of line, got byte \(ch)")
    }

    private func ensureRootObject() throws -> MutableObject {
        if rootKind == .none {
            let obj = MutableObject()
            rootValue = .object(obj)
            rootKind = .object
            hasRootValue = true
            return obj
        }
        guard rootKind == .object, case .object(let obj) = rootValue else {
            try fail(.pathConflict, "Cannot mix root object keys/sections with non-object root")
        }
        return obj
    }

    private func ensureRootArray() throws -> MutableArray {
        if rootKind == .none {
            let arr = MutableArray()
            rootValue = .array(arr)
            rootKind = .array
            hasRootValue = true
            return arr
        }
        guard rootKind == .array, case .array(let arr) = rootValue else {
            try fail(.pathConflict, "Cannot mix root array with non-array root")
        }
        return arr
    }

    func run() -> InternalParseOutput {
        var sawEofSentinel = false

        while pos < len {
            let lineStartPos = pos
            skipHws()
            if pos >= len { break }

            let ch = peek()
            if isLineEnd(ch) {
                _ = try? consumeLineEnd()
                continue
            }

            // Comments strictly forbidden everywhere
            if ch == 35 || ch == 59 {
                return handleError(
                    TautError(code: .commentsForbidden, message: "Comments are forbidden in TAUT", offset: pos, line: line, column: col),
                    lineStartPos: lineStartPos
                )
            }
            if ch == 47 && peekAt(pos + 1) == 47 {
                return handleError(
                    TautError(code: .commentsForbidden, message: "Comments are forbidden in TAUT", offset: pos, line: line, column: col),
                    lineStartPos: lineStartPos
                )
            }

            if sawEofSentinel {
                return handleError(
                    TautError(code: .trailingContentAfterEof, message: "Unexpected content after @. EOF sentinel", offset: pos, line: line, column: col),
                    lineStartPos: lineStartPos
                )
            }

            do {
                if ch == 37 { // %
                    if phase != .envelope {
                        try fail(.envelopeOutOfOrder, "Envelope directives (%) must appear at the top of the document")
                    }
                    try parseEnvelopeLine()
                    continue
                }

                if ch == 36 && (phase == .envelope || phase == .dict) { // $
                    phase = .dict
                    try parseDictLine()
                    continue
                }

                if ch == 36 && phase == .body && mode != .table {
                    try fail(.dictAfterBody, "Dictionary definitions ($) are not allowed after the body begins")
                }

                if ch == 64 { // @
                    phase = .body
                    let isEof = try parseAtLine()
                    if isEof {
                        sawEofSentinel = true
                        phase = .eof
                        activeSection = nil
                    }
                    continue
                }

                phase = .body
                if mode == .table {
                    try parseTableRowOrPatchDelete()
                } else {
                    if activeObject == nil && !isPatchMode {
                        activeObject = try ensureRootObject()
                        activePath = []
                    }
                    if ch == 126 { // ~
                        try parsePatchDeleteKey()
                    } else {
                        try parseKvLine()
                    }
                }
            } catch let err as TautError {
                return handleError(err, lineStartPos: lineStartPos)
            } catch {
                return handleError(
                    TautError(code: .unexpectedToken, message: "\(error)", offset: pos, line: line, column: col),
                    lineStartPos: lineStartPos
                )
            }
        }

        if !sawEofSentinel {
            if recoverMode {
                let val: TautValue? = hasRootValue ? rootValue?.freeze() : (isPatchMode ? nil : .object([:]))
                return InternalParseOutput(
                    value: val,
                    meta: meta,
                    truncated: true,
                    truncatedAt: pos,
                    activeSection: activeSection,
                    warnings: warnings,
                    patchOps: patchOps,
                    error: nil
                )
            }
            let err = TautError(
                code: .missingEofSentinel,
                message: "Document terminated without @. EOF sentinel",
                offset: pos,
                line: line,
                column: col
            )
            return InternalParseOutput(
                value: nil,
                meta: meta,
                truncated: true,
                truncatedAt: pos,
                activeSection: activeSection,
                warnings: warnings,
                patchOps: patchOps,
                error: err
            )
        }

        let finalValue: TautValue = hasRootValue ? (rootValue?.freeze() ?? .object([:])) : .object([:])

        if let counts = meta.count, case .object = finalValue {
            for (countPath, expectedCount) in counts {
                if case .array(let arr) = lookupCountTarget(finalValue, dotPath: countPath), arr.count != expectedCount {
                    warnings.append("Count mismatch for '\(countPath)': expected \(expectedCount), got \(arr.count)")
                }
            }
        }

        return InternalParseOutput(
            value: finalValue,
            meta: meta,
            truncated: false,
            truncatedAt: nil,
            activeSection: nil,
            warnings: warnings,
            patchOps: patchOps,
            error: nil
        )
    }

    private func lookupCountTarget(_ root: TautValue, dotPath: String) -> TautValue? {
        let parts = dotPath.split(separator: ".").map(String.init)
        var cur: TautValue = root
        for part in parts {
            guard case .object(let dict) = cur, let next = dict[part] else {
                return nil
            }
            cur = next
        }
        return cur
    }

    private func handleError(_ err: TautError, lineStartPos: Int) -> InternalParseOutput {
        if recoverMode && isEofTruncation(err, lineStartPos: lineStartPos) {
            let val: TautValue = hasRootValue ? (rootValue?.freeze() ?? .object([:])) : .object([:])
            return InternalParseOutput(
                value: val,
                meta: meta,
                truncated: true,
                truncatedAt: lineStartPos,
                activeSection: activeSection,
                warnings: warnings,
                patchOps: patchOps,
                error: nil
            )
        }
        return InternalParseOutput(
            value: nil,
            meta: meta,
            truncated: false,
            truncatedAt: nil,
            activeSection: activeSection,
            warnings: warnings,
            patchOps: patchOps,
            error: err
        )
    }

    private func isEofTruncation(_ err: TautError, lineStartPos: Int) -> Bool {
        if err.code == .unterminatedString || err.code == .missingEofSentinel || err.code == .unclosedContainer {
            return pos >= len
        }
        var restHasNewline = false
        var idx = lineStartPos
        while idx < len {
            if bytes[idx] == 10 || bytes[idx] == 13 {
                restHasNewline = true
                break
            }
            idx += 1
        }
        return !restHasNewline && pos >= len
    }

    private func parseEnvelopeLine() throws {
        advance() // '%'
        let directive = try readBareKey()
        guard isHws(peek()) else {
            try fail(.unexpectedToken, "Expected space after envelope directive")
        }
        skipHws()

        if directive == "count" {
            let start = pos
            while pos < len && !isHws(peek()) && !isLineEnd(peek()) && peek() != 61 {
                advance()
            }
            let pathStr = sliceString(start, pos)
            guard peek() == 61 else {
                try fail(.unexpectedToken, "Expected '=' in %count directive")
            }
            advance() // '='
            let countVal = try readNumber()
            guard countVal.isFinite && countVal.rounded(.towardZero) == countVal && countVal >= 0 else {
                try fail(.invalidNumber, "%count expects a non-negative integer")
            }
            if meta.count == nil { meta.count = [:] }
            meta.count?[pathStr] = Int(countVal)
            try consumeLineEnd()
            return
        }

        let val = try readInlineValue()
        try consumeLineEnd()

        if directive == "mode" {
            guard case .string(let s) = val, let parsedMode = TautMode(rawValue: s) else {
                try fail(.unexpectedToken, "Invalid %mode value")
            }
            if coreOnly && parsedMode == .patch {
                try fail(.patchOpInFullMode, "%mode patch is not permitted in strict Core mode")
            }
            meta.mode = parsedMode
        } else if directive == "v" {
            guard case .number(let n) = val else {
                try fail(.invalidNumber, "%v expects a number")
            }
            meta.v = n
        } else if directive == "schema", case .string(let s) = val {
            meta.schema = s
        } else if directive == "src", case .string(let s) = val {
            meta.src = s
        } else {
            meta.extra[directive] = val
        }
    }

    private func parseDictLine() throws {
        advance() // '$'
        let hashId = try readHashId()
        if dict[hashId] != nil {
            try fail(.duplicateAlias, "Duplicate dictionary alias '$\(hashId)'")
        }
        guard isHws(peek()) else {
            try fail(.unexpectedToken, "Expected space after dictionary alias")
        }
        skipHws()
        guard peek() == 34 else {
            try fail(.unexpectedToken, "Dictionary value must be a quoted string")
        }
        let strVal = try readQuotedString()
        try consumeLineEnd()
        dict[hashId] = strVal
    }

    private func parseAtLine() throws -> Bool {
        advance() // '@'
        let next = peek()

        // 1. "@." EOF Sentinel
        if next == 46 {
            advance()
            skipHws()
            if pos < len {
                if isLineEnd(peek()) {
                    try consumeLineEnd()
                } else {
                    try fail(.trailingContentAfterEof, "Unexpected token on @. EOF line")
                }
            }
            return true
        }

        // 2. "@= <value | multiline>"
        if next == 61 {
            advance()
            if hasRootValue {
                try fail(.pathConflict, "@= root value cannot appear after other root entries")
            }
            guard isHws(peek()) else {
                try fail(.unexpectedToken, "Expected space after @=")
            }
            skipHws()
            if peek() == 124 {
                activeSection = "@="
                let ml = try readMultiline()
                rootValue = .scalar(.string(ml))
            } else {
                let val = try readInlineValue()
                try consumeLineEnd()
                rootValue = .scalar(val)
            }
            hasRootValue = true
            rootKind = .scalar
            mode = .object
            activeObject = nil
            return false
        }

        // 3. "@[...]" Root table / cursor / resume / ext
        if next == 91 {
            let second = peekAt(pos + 1)
            let third = peekAt(pos + 2)

            if second == 93 {
                advance() // '['
                advance() // ']'
                if peek() == 46 {
                    advance() // '.'
                    let segs = try readPath()
                    let rootArr = try ensureRootArray()
                    guard let lastVal = rootArr.items.last else {
                        try fail(.emptyCursorTarget, "Root array cursor '@[]' referenced before any element was appended")
                    }
                    guard case .object(let lastElem) = lastVal else {
                        try fail(.pathConflict, "Active element of root '@[]' is not an object")
                    }
                    let after = peek()
                    if after == 91 {
                        let sub2 = peekAt(pos + 1)
                        let sub3 = peekAt(pos + 2)
                        if sub2 == 43 && sub3 == 93 {
                            advance(); advance(); advance()
                            try consumeLineEnd()
                            let resumed = try resolveTableResumeTargetFrom(lastElem, segs)
                            activePath = segs
                            activeSection = "[].\(formatPathLabel(segs))"
                            mode = .table
                            activeTable = resumed.arr
                            activeColumns = resumed.cols
                            activeObject = nil
                            return false
                        }
                        if sub2 == 46 && sub3 == 93 {
                            advance(); advance(); advance()
                            try consumeLineEnd()
                            activePath = segs
                            activeSection = "[].\(formatPathLabel(segs))"
                            mode = .object
                            activeTable = nil
                            activeObject = try resolveCurrentElemTargetFrom(lastElem, segs)
                            return false
                        }
                        let cols = try readTableHeader()
                        activePath = segs
                        activeSection = "[].\(formatPathLabel(segs))"
                        mode = .table
                        activeColumns = cols
                        activeObject = nil
                        let tbl = try resolveTableTargetFrom(lastElem, segs)
                        activeTable = tbl
                        tableSchemas[ObjectIdentifier(tbl)] = cols
                        return false
                    }
                    try consumeLineEnd()
                    activePath = segs
                    activeSection = "[].\(formatPathLabel(segs))"
                    mode = .object
                    activeTable = nil
                    activeObject = try resolveObjectOrCursorTargetFrom(lastElem, segs)
                    return false
                }
                // "@[]" Root array cursor append
                try consumeLineEnd()
                let rootArr = try ensureRootArray()
                let elem = MutableObject()
                rootArr.items.append(.object(elem))
                mode = .object
                activeObject = elem
                activeTable = nil
                activePath = []
                activeSection = "[]"
                return false
            }

            // "@[+]" Root table append
            if second == 43 && third == 93 {
                advance(); advance(); advance()
                try consumeLineEnd()
                guard rootKind == .array, case .array(let rootArr) = rootValue else {
                    try fail(.emptyCursorTarget, "Root table resume '@[+]' requires an existing root table")
                }
                guard let cols = tableSchemas[ObjectIdentifier(rootArr)] else {
                    try fail(.emptyCursorTarget, "Root table resume '@[+]' referenced before '@[cols]' was declared")
                }
                mode = .table
                activeTable = rootArr
                activeColumns = cols
                activeObject = nil
                activePath = []
                activeSection = "[]"
                return false
            }

            // "@[.]" Root tail sub-section
            if second == 46 && third == 93 {
                advance(); advance(); advance()
                try consumeLineEnd()
                guard rootKind == .array, case .array(let rootArr) = rootValue else {
                    try fail(.emptyCursorTarget, "Root current-row extension '@[.]' requires a non-empty root array")
                }
                guard let lastVal = rootArr.items.last else {
                    try fail(.emptyCursorTarget, "Root current-row extension '@[.]' has no active element")
                }
                guard case .object(let lastElem) = lastVal else {
                    try fail(.pathConflict, "Active element of root array is not an object")
                }
                mode = .object
                activeObject = lastElem
                activeTable = nil
                activePath = []
                activeSection = "[]"
                return false
            }

            // "@[cols]" Root table
            let cols = try readTableHeader()
            let rootArr = try ensureRootArray()
            tableSchemas[ObjectIdentifier(rootArr)] = cols
            mode = .table
            activeTable = rootArr
            activeObject = nil
            activeColumns = cols
            activePath = []
            activeSection = "[]"
            return false
        }

        // 4. "@path..."
        let segs = try readPath()
        let after = peek()

        if after == 91 {
            let sub2 = peekAt(pos + 1)
            let sub3 = peekAt(pos + 2)
            if sub2 == 43 && sub3 == 93 {
                advance(); advance(); advance()
                try consumeLineEnd()
                let resumed = try resolveTableResumeTargetFrom(try ensureRootObject(), segs)
                activePath = segs
                activeSection = formatPathLabel(segs)
                mode = .table
                activeTable = resumed.arr
                activeColumns = resumed.cols
                activeObject = nil
                return false
            }
            if sub2 == 46 && sub3 == 93 {
                advance(); advance(); advance()
                try consumeLineEnd()
                activePath = segs
                activeSection = formatPathLabel(segs)
                mode = .object
                activeTable = nil
                activeObject = try resolveCurrentElemTargetFrom(try ensureRootObject(), segs)
                return false
            }
            let cols = try readTableHeader()
            activePath = segs
            activeSection = formatPathLabel(segs)
            mode = .table
            activeColumns = cols
            activeObject = nil
            if isPatchMode {
                activeTable = nil
            } else {
                let tbl = try resolveTableTargetFrom(try ensureRootObject(), segs)
                activeTable = tbl
                tableSchemas[ObjectIdentifier(tbl)] = cols
            }
            return false
        }

        if isHws(after) {
            skipHws()
            if peek() == 126 {
                if !isPatchMode {
                    try fail(.patchOpInFullMode, "Section deletion (@path ~) is only valid in %mode patch")
                }
                advance()
                try consumeLineEnd()
                patchOps.append(.delSection(path: segs))
                mode = .object
                activeObject = nil
                activeTable = nil
                activePath = segs
                activeSection = formatPathLabel(segs)
                return false
            }
        }

        try consumeLineEnd()
        activePath = segs
        activeSection = formatPathLabel(segs)
        mode = .object
        activeTable = nil
        if isPatchMode {
            activeObject = nil
        } else {
            activeObject = try resolveObjectOrCursorTargetFrom(try ensureRootObject(), segs)
        }
        return false
    }

    private func resolveParentObjectFrom(_ base: MutableObject, _ segs: [PathSegment]) throws -> MutableObject {
        var cur = base
        if segs.count <= 1 { return cur }
        for i in 0..<(segs.count - 1) {
            let seg = segs[i]
            if seg.cursor {
                guard let existing = cur.map[seg.key], case .array(let arr) = existing, let lastVal = arr.items.last else {
                    try fail(.emptyCursorTarget, "Array cursor '\(seg.key)[]' referenced before any element was appended")
                }
                guard case .object(let lastElem) = lastVal else {
                    try fail(.pathConflict, "Active element of '\(seg.key)[]' is not an object")
                }
                cur = lastElem
            } else {
                if let existing = cur.map[seg.key] {
                    guard case .object(let nextObj) = existing else {
                        try fail(.pathConflict, "Path segment '\(seg.key)' conflicts with non-object value")
                    }
                    cur = nextObj
                } else {
                    let nextObj = MutableObject()
                    cur.map[seg.key] = .object(nextObj)
                    cur = nextObj
                }
            }
        }
        return cur
    }

    private func resolveTableResumeTargetFrom(
        _ base: MutableObject,
        _ segs: [PathSegment]
    ) throws -> (arr: MutableArray, cols: [TautColumnDef]) {
        let parent = try resolveParentObjectFrom(base, segs)
        let last = segs[segs.count - 1]
        if last.cursor {
            try fail(.invalidPath, "Table resume '[+]' cannot directly follow '[]' cursor without a property name")
        }
        guard let existing = parent.map[last.key] else {
            try fail(.emptyCursorTarget, "Table resume '@\(formatPathLabel(segs))[+]' referenced before table was declared")
        }
        guard case .array(let arr) = existing else {
            try fail(.pathConflict, "Table resume '@\(formatPathLabel(segs))[+]' conflicts with non-array value")
        }
        guard let cols = tableSchemas[ObjectIdentifier(arr)] else {
            try fail(.emptyCursorTarget, "Table resume '@\(formatPathLabel(segs))[+]' requires an existing table schema")
        }
        return (arr, cols)
    }

    private func resolveCurrentElemTargetFrom(_ base: MutableObject, _ segs: [PathSegment]) throws -> MutableObject {
        let parent = try resolveParentObjectFrom(base, segs)
        let last = segs[segs.count - 1]
        if last.cursor {
            try fail(.invalidPath, "Current-row extension '[.]' cannot directly follow '[]' cursor without a property name")
        }
        guard let existing = parent.map[last.key], case .array(let arr) = existing, let lastVal = arr.items.last else {
            try fail(.emptyCursorTarget, "Current-row extension '@\(formatPathLabel(segs))[.]' has no active element")
        }
        guard case .object(let lastElem) = lastVal else {
            try fail(.pathConflict, "Active element of '@\(formatPathLabel(segs))' is not an object")
        }
        return lastElem
    }

    private func resolveObjectOrCursorTargetFrom(_ base: MutableObject, _ segs: [PathSegment]) throws -> MutableObject {
        let parent = try resolveParentObjectFrom(base, segs)
        let last = segs[segs.count - 1]

        if last.cursor {
            let arr: MutableArray
            if let existing = parent.map[last.key] {
                guard case .array(let a) = existing else {
                    try fail(.pathConflict, "Path '\(last.key)[]' conflicts with non-array value")
                }
                arr = a
            } else {
                arr = MutableArray()
                parent.map[last.key] = .array(arr)
            }
            let elem = MutableObject()
            arr.items.append(.object(elem))
            explicitlyOpened.insert(ObjectIdentifier(elem))
            return elem
        }

        if let existing = parent.map[last.key] {
            guard case .object(let obj) = existing else {
                try fail(.pathConflict, "Section '@\(last.key)' conflicts with existing non-object value")
            }
            if explicitlyOpened.contains(ObjectIdentifier(obj)) {
                try fail(.duplicateKey, "Duplicate section '@\(formatPathLabel(segs))'")
            }
            explicitlyOpened.insert(ObjectIdentifier(obj))
            return obj
        }

        let obj = MutableObject()
        parent.map[last.key] = .object(obj)
        explicitlyOpened.insert(ObjectIdentifier(obj))
        return obj
    }

    private func resolveTableTargetFrom(_ base: MutableObject, _ segs: [PathSegment]) throws -> MutableArray {
        let parent = try resolveParentObjectFrom(base, segs)
        let last = segs[segs.count - 1]
        if last.cursor {
            try fail(.invalidPath, "Table header cannot directly follow '[]' cursor without a property name")
        }
        if parent.map[last.key] != nil {
            try fail(.pathConflict, "Table '@\(formatPathLabel(segs))' conflicts with existing property")
        }
        let arr = MutableArray()
        parent.map[last.key] = .array(arr)
        return arr
    }

    private func parseKvLine() throws {
        let key = try readKey()
        guard isHws(peek()) else {
            try fail(.unexpectedToken, "Expected space after key '\(key)'")
        }
        skipHws()

        let val: TautValue
        if peek() == 124 {
            let prevSection = activeSection
            activeSection = prevSection != nil ? "\(prevSection!).\(key)" : key
            val = .string(try readMultiline())
            if pos < len {
                activeSection = prevSection
            }
        } else {
            val = try readInlineValue()
            let gotEnd = try consumeLineEnd()
            if !gotEnd && recoverMode {
                try fail(.missingEofSentinel, "Truncated kv_line at EOF")
            }
        }

        if isPatchMode {
            patchOps.append(.setKv(path: activePath, key: key, value: val))
            return
        }

        guard let target = activeObject else {
            try fail(.unexpectedToken, "No active object for key '\(key)'")
        }
        if target.map[key] != nil {
            try fail(.duplicateKey, "Duplicate key '\(key)'")
        }
        target.map[key] = .scalar(val)
    }

    private func parsePatchDeleteKey() throws {
        if !isPatchMode {
            try fail(.patchOpInFullMode, "Key deletion (~key) is only valid in %mode patch")
        }
        advance()
        let key = try readKey()
        try consumeLineEnd()
        patchOps.append(.delKey(path: activePath, key: key))
    }

    private func parseTableRowOrPatchDelete() throws {
        if isPatchMode && peek() == 126 {
            let nextAfter = peekAt(pos + 1)
            if nextAfter != -1 && !isHws(nextAfter) && !isLineEnd(nextAfter) {
                advance()
                let pkCols = activeColumns.filter(\.isPrimaryKey).map(\.name)
                if pkCols.isEmpty {
                    try fail(.invalidPatchTarget, "Patch row deletion requires at least one primary key (!) column")
                }
                var pkVals: [TautValue] = []
                for i in 0..<pkCols.count {
                    if i > 0 {
                        guard isHws(peek()) else {
                            try fail(.tableCellCountMismatch, "Expected space between composite PK values")
                        }
                        skipHws()
                    }
                    pkVals.append(try readInlineValue())
                }
                try consumeLineEnd()
                patchOps.append(.delRow(path: activePath, pkColumns: pkCols, pkValues: pkVals))
                return
            }
        }

        var cells: [CellValue] = []
        let colCount = activeColumns.count
        cells.reserveCapacity(colCount)

        for i in 0..<colCount {
            if i > 0 {
                if !isHws(peek()) {
                    if pos >= len && recoverMode {
                        try fail(.missingEofSentinel, "Truncated table row")
                    }
                    try fail(.tableCellCountMismatch, "Expected \(colCount) cells in table row, got \(i)")
                }
                skipHws()
                if pos >= len || isLineEnd(peek()) {
                    try fail(.tableCellCountMismatch, "Expected \(colCount) cells in table row, got \(i)")
                }
            }
            if peek() == 126 {
                advance()
                cells.append(.absent)
            } else {
                cells.append(.value(try readInlineValue()))
            }
        }

        skipHws()
        if pos < len && !isLineEnd(peek()) {
            try fail(.tableCellCountMismatch, "Too many cells in table row (expected \(colCount))")
        }
        let gotNl = try consumeLineEnd()
        if !gotNl && recoverMode {
            try fail(.missingEofSentinel, "Truncated table row without newline")
        }

        for i in 0..<colCount {
            if !validateTypeHint(activeColumns[i], cells[i]) {
                let colDef = activeColumns[i]
                try fail(.typeHintMismatch, "Column '\(colDef.name)' expects type '\(colDef.typeCode?.rawValue ?? "?")\(colDef.nullable ? "?" : "")'")
            }
        }

        if isPatchMode {
            patchOps.append(.upsertRow(path: activePath, columns: activeColumns, cells: cells))
            return
        }

        let rowObj = MutableObject()
        for i in 0..<colCount {
            if case .value(let v) = cells[i] {
                rowObj.map[activeColumns[i].name] = .scalar(v)
            }
        }
        activeTable?.items.append(.object(rowObj))
    }

    private func readMultiline() throws -> String {
        advance() // '|'
        let gotOpenNl = try consumeLineEnd()
        if !gotOpenNl {
            try fail(.emptyMultiline, "Multiline opener '|' must be followed by a newline")
        }

        var lines: [String] = []
        while pos < len {
            let savedPos = pos
            let savedLine = line
            let savedCol = col

            skipHws()
            if pos >= len || peek() != 124 {
                pos = savedPos
                line = savedLine
                col = savedCol
                break
            }

            advance() // '|'
            let contentStart = pos
            while pos < len && !isLineEnd(peek()) {
                advance()
            }
            let lineText = sliceString(contentStart, pos)

            if pos >= len {
                if recoverMode {
                    if !lines.isEmpty {
                        return lines.joined(separator: "\n")
                    }
                    try fail(.missingEofSentinel, "Truncated multiline block")
                }
                try fail(.missingEofSentinel, "Multiline line missing trailing newline")
            }

            if bytes[pos] == 13 {
                advance()
                if pos < len && bytes[pos] == 10 { advance() }
            } else if bytes[pos] == 10 {
                advance()
            }
            lines.append(lineText)
        }

        if lines.isEmpty {
            try fail(.emptyMultiline, "Multiline block must contain at least one '|' line")
        }
        return lines.joined(separator: "\n")
    }

    private func readPath() throws -> [PathSegment] {
        var segs: [PathSegment] = []
        while true {
            let key = try readKey()
            var cursor = false
            if peek() == 91 && peekAt(pos + 1) == 93 {
                advance()
                advance()
                cursor = true
            }
            segs.append(PathSegment(key: key, cursor: cursor))
            if peek() == 46 {
                advance()
                continue
            }
            break
        }
        return segs
    }

    private func readTableHeader() throws -> [TautColumnDef] {
        advance() // '['
        var cols: [TautColumnDef] = []
        var seen: Set<String> = []

        skipHws()
        if peek() == 93 {
            try fail(.invalidTableHeader, "Table header must declare at least one column")
        }

        while pos < len {
            let name = try readKey()
            if seen.contains(name) {
                try fail(.duplicateColumn, "Duplicate column '\(name)' in table header")
            }
            seen.insert(name)

            var isPrimaryKey = false
            if peek() == 33 {
                advance()
                isPrimaryKey = true
            }

            var typeCode: TautTypeCode? = nil
            var nullable = false
            if peek() == 58 {
                advance()
                guard pos < len, let scalar = UnicodeScalar(advance()), let tc = TautTypeCode(rawValue: Character(scalar)) else {
                    try fail(.invalidTableHeader, "Unknown type hint in table header")
                }
                typeCode = tc
                if peek() == 63 {
                    advance()
                    nullable = true
                }
            }

            cols.append(TautColumnDef(name: name, isPrimaryKey: isPrimaryKey, typeCode: typeCode, nullable: nullable))

            if peek() == 93 {
                advance()
                break
            }
            guard isHws(peek()) else {
                try fail(.invalidTableHeader, "Expected space or ']' in table header")
            }
            skipHws()
            if peek() == 93 {
                advance()
                break
            }
        }

        try consumeLineEnd()
        return cols
    }

    private func readInlineValue() throws -> TautValue {
        let ch = peek()
        if ch == -1 {
            try fail(.unexpectedToken, "Unexpected EOF while reading value")
        }
        if ch == 34 { return .string(try readQuotedString()) }
        if ch == 45 || isDigit(ch) { return .number(try readNumber()) }
        if ch == 91 { return .array(try readInlineArray()) }
        if ch == 123 { return .object(try readInlineObject()) }
        if ch == 36 {
            advance()
            let id = try readHashId()
            guard let resolved = dict[id] else {
                try fail(.undefinedAlias, "Undefined alias '$\(id)'")
            }
            return .string(resolved)
        }
        if ch == 38 {
            if coreOnly {
                try fail(.layer2InCoreMode, "External blob reference (&) is not allowed in strict Core mode")
            }
            return .blobRef(try readBlobRef())
        }
        if isIdentStart(ch) { return readBareValue() }
        if ch == 43 || ch == 46 {
            try fail(.invalidNumber, "Invalid numeric literal")
        }
        try fail(.unexpectedToken, "Unexpected byte \(ch) at value start")
    }

    private func readInlineArray() throws -> [TautValue] {
        if inlineDepth >= maxNestingDepth {
            try fail(.maxDepthExceeded, "Maximum inline nesting depth (\(maxNestingDepth)) exceeded")
        }
        inlineDepth += 1
        defer { inlineDepth -= 1 }
        advance() // '['
        var arr: [TautValue] = []
        skipHws()
        if peek() == 93 {
            advance()
            return arr
        }
        while true {
            if pos >= len || isLineEnd(peek()) {
                try fail(.unclosedContainer, "Unclosed inline array '['")
            }
            arr.append(try readInlineValue())
            let next = peek()
            if next == 93 {
                advance()
                return arr
            }
            if next == 44 {
                try fail(.unexpectedToken, "Commas are not allowed in inline arrays")
            }
            if !isHws(next) {
                if pos >= len || isLineEnd(next) {
                    try fail(.unclosedContainer, "Unclosed inline array '['")
                }
                try fail(.unexpectedToken, "Expected space or ']' in inline array")
            }
            skipHws()
            if peek() == 93 {
                advance()
                return arr
            }
        }
    }

    private func readInlineObject() throws -> [String: TautValue] {
        if inlineDepth >= maxNestingDepth {
            try fail(.maxDepthExceeded, "Maximum inline nesting depth (\(maxNestingDepth)) exceeded")
        }
        inlineDepth += 1
        defer { inlineDepth -= 1 }
        advance() // '{'
        var obj: [String: TautValue] = [:]
        skipHws()
        if peek() == 125 {
            advance()
            return obj
        }
        while true {
            if pos >= len || isLineEnd(peek()) {
                try fail(.unclosedContainer, "Unclosed inline object '{'")
            }
            let key = try readKey()
            guard isHws(peek()) else {
                try fail(.unexpectedToken, "Expected space after inline object key '\(key)'")
            }
            skipHws()
            let val = try readInlineValue()
            if obj[key] != nil {
                try fail(.duplicateKey, "Duplicate key '\(key)' in inline object")
            }
            obj[key] = val

            let next = peek()
            if next == 125 {
                advance()
                return obj
            }
            if next == 44 {
                try fail(.unexpectedToken, "Commas are not allowed in inline objects")
            }
            if !isHws(next) {
                if pos >= len || isLineEnd(next) {
                    try fail(.unclosedContainer, "Unclosed inline object '{'")
                }
                try fail(.unexpectedToken, "Expected space or '}' in inline object")
            }
            skipHws()
            if peek() == 125 {
                advance()
                return obj
            }
        }
    }

    private func readBlobRef() throws -> TautBlobRef {
        advance() // '&'
        let scheme = try readBareKey()
        guard peek() == 58 else {
            try fail(.invalidBlobRef, "Expected ':' after blob scheme")
        }
        advance()
        let idStart = pos
        while pos < len && isBlobIdChar(peek()) { advance() }
        let id = sliceString(idStart, pos)
        if id.isEmpty {
            try fail(.invalidBlobRef, "Empty blob reference ID")
        }

        var params: [String: String] = [:]
        while peek() == 59 {
            advance()
            let pKey = try readBareKey()
            guard peek() == 61 else {
                try fail(.invalidBlobRef, "Expected '=' after blob param '\(pKey)'")
            }
            advance()
            let vStart = pos
            while pos < len && isBlobIdChar(peek()) { advance() }
            let pVal = sliceString(vStart, pos)
            if pVal.isEmpty {
                try fail(.invalidBlobRef, "Empty value for blob param '\(pKey)'")
            }
            params[pKey] = pVal
        }
        return TautBlobRef(scheme: scheme, id: id, params: params)
    }

    private func readKey() throws -> String {
        if peek() == 34 {
            return try readQuotedString()
        }
        return try readBareKey()
    }

    private func readBareKey() throws -> String {
        let start = pos
        if pos >= len || !isIdentStart(peek()) {
            try fail(.unexpectedToken, "Expected identifier key")
        }
        advance()
        while pos < len && isKeyCont(peek()) { advance() }
        return sliceString(start, pos)
    }

    private func readHashId() throws -> String {
        let start = pos
        while pos < len && isBase36Lower(peek()) { advance() }
        let id = sliceString(start, pos)
        let next = peek()
        if id.count < 2 || (next != -1 && !isHws(next) && !isLineEnd(next) && next != 93 && next != 125) {
            try fail(.invalidHashId, "Invalid lowercase Base36 hash_id '\(id)'")
        }
        return id
    }

    private func readBareValue() -> TautValue {
        let start = pos
        advance()
        while pos < len && isValCont(peek()) { advance() }
        let word = sliceString(start, pos)
        if word == "true" { return .bool(true) }
        if word == "false" { return .bool(false) }
        if word == "null" { return .null }
        return .string(word)
    }

    private func readNumber() throws -> Double {
        let start = pos
        if peek() == 45 { advance() }
        let first = peek()
        if first == 48 {
            advance()
            if isDigit(peek()) {
                try fail(.invalidNumber, "Leading zeros are not allowed in numbers")
            }
        } else if first >= 49 && first <= 57 {
            advance()
            while isDigit(peek()) { advance() }
        } else {
            try fail(.invalidNumber, "Expected digit in number")
        }

        if peek() == 46 {
            advance()
            if !isDigit(peek()) {
                try fail(.invalidNumber, "Expected digit after decimal point")
            }
            while isDigit(peek()) { advance() }
        }

        if peek() == 101 || peek() == 69 {
            advance()
            if peek() == 43 || peek() == 45 { advance() }
            if !isDigit(peek()) {
                try fail(.invalidNumber, "Expected digit in exponent")
            }
            while isDigit(peek()) { advance() }
        }

        let raw = sliceString(start, pos)
        guard let num = Double(raw), num.isFinite else {
            try fail(.invalidNumber, "Number out of finite range: \(raw)")
        }
        return num == 0 ? 0.0 : num
    }

    private func readHex4() throws -> UInt16 {
        guard pos + 4 <= len else {
            try fail(.invalidEscape, "Incomplete \\uXXXX escape")
        }
        var value: UInt16 = 0
        for _ in 0..<4 {
            let b = advance()
            let digit: UInt16
            switch b {
            case 48...57: digit = UInt16(b - 48)
            case 65...70: digit = UInt16(b - 65 + 10)
            case 97...102: digit = UInt16(b - 97 + 10)
            default:
                try fail(.invalidEscape, "Invalid hex digit in \\uXXXX escape")
            }
            value = (value << 4) | digit
        }
        return value
    }

    private func readQuotedString() throws -> String {
        advance() // opening '"'
        var outBytes: [UInt8] = []
        while pos < len {
            let b = bytes[pos]
            if b == 34 {
                advance()
                return String(decoding: outBytes, as: UTF8.self)
            }
            if b == 92 {
                advance()
                if pos >= len {
                    try fail(.unterminatedString, "Unterminated escape in string")
                }
                let esc = advance()
                switch esc {
                case 34: outBytes.append(34)
                case 92: outBytes.append(92)
                case 47: outBytes.append(47)
                case 98: outBytes.append(8)
                case 102: outBytes.append(12)
                case 110: outBytes.append(10)
                case 114: outBytes.append(13)
                case 116: outBytes.append(9)
                case 117:
                    let codeUnit = try readHex4()
                    if (0xD800...0xDBFF).contains(codeUnit) {
                        if pos + 6 <= len && bytes[pos] == 92 && bytes[pos + 1] == 117 {
                            advance()
                            advance()
                            let low = try readHex4()
                            if (0xDC00...0xDFFF).contains(low) {
                                let scalarVal = 0x10000 + ((UInt32(codeUnit) - 0xD800) << 10) + (UInt32(low) - 0xDC00)
                                if let scalar = UnicodeScalar(scalarVal) {
                                    outBytes.append(contentsOf: String(scalar).utf8)
                                }
                                continue
                            }
                        }
                        try fail(.invalidEscape, "Invalid UTF-16 surrogate pair in \\uXXXX escape")
                    } else if let scalar = UnicodeScalar(codeUnit) {
                        outBytes.append(contentsOf: String(scalar).utf8)
                    } else {
                        try fail(.invalidEscape, "Invalid unicode scalar in \\uXXXX escape")
                    }
                default:
                    try fail(.invalidEscape, "Invalid escape sequence")
                }
                continue
            }
            if b < 0x20 {
                try fail(.unescapedControlChar, "Unescaped control character U+\(String(b, radix: 16))")
            }
            outBytes.append(b)
            advance()
        }
        try fail(.unterminatedString, "Unterminated quoted string")
    }
}

internal enum TautParser {
    static func internalParse(_ input: String, coreOnly: Bool, recoverMode: Bool) -> InternalParseOutput {
        Scanner(input, coreOnly: coreOnly, recoverMode: recoverMode).run()
    }
}
