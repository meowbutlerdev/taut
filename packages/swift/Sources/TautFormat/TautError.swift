import Foundation

public enum TautErrorCode: String, Equatable, Sendable {
    case commentsForbidden = "COMMENTS_FORBIDDEN"
    case invalidNumber = "INVALID_NUMBER"
    case unescapedControlChar = "UNESCAPED_CONTROL_CHAR"
    case invalidEscape = "INVALID_ESCAPE"
    case invalidHashId = "INVALID_HASH_ID"
    case missingEofSentinel = "MISSING_EOF_SENTINEL"
    case unexpectedToken = "UNEXPECTED_TOKEN"
    case emptyMultiline = "EMPTY_MULTILINE"
    case dictAfterBody = "DICT_AFTER_BODY"
    case envelopeOutOfOrder = "ENVELOPE_OUT_OF_ORDER"
    case tableCellCountMismatch = "TABLE_CELL_COUNT_MISMATCH"
    case trailingContentAfterEof = "TRAILING_CONTENT_AFTER_EOF"
    case unclosedContainer = "UNCLOSED_CONTAINER"
    case unterminatedString = "UNTERMINATED_STRING"
    case undefinedAlias = "UNDEFINED_ALIAS"
    case duplicateAlias = "DUPLICATE_ALIAS"
    case duplicateKey = "DUPLICATE_KEY"
    case duplicateColumn = "DUPLICATE_COLUMN"
    case pathConflict = "PATH_CONFLICT"
    case emptyCursorTarget = "EMPTY_CURSOR_TARGET"
    case typeHintMismatch = "TYPE_HINT_MISMATCH"
    case layer2InCoreMode = "LAYER2_IN_CORE_MODE"
    case patchOpInFullMode = "PATCH_OP_IN_FULL_MODE"
    case invalidBlobRef = "INVALID_BLOB_REF"
    case invalidPath = "INVALID_PATH"
    case invalidTableHeader = "INVALID_TABLE_HEADER"
    case invalidPatchTarget = "INVALID_PATCH_TARGET"
    case maxDepthExceeded = "MAX_DEPTH_EXCEEDED"
    case invalidJson = "INVALID_JSON"
}

public struct TautError: Error, LocalizedError, Equatable, Sendable {
    public let code: TautErrorCode
    public let message: String
    public let offset: Int
    public let line: Int
    public let column: Int

    public init(
        code: TautErrorCode,
        message: String,
        offset: Int,
        line: Int,
        column: Int
    ) {
        self.code = code
        self.message = message
        self.offset = offset
        self.line = line
        self.column = column
    }

    public var errorDescription: String? {
        "\(message) (\(code.rawValue) at \(line):\(column))"
    }
}
