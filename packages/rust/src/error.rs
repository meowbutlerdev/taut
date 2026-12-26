use std::fmt;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub enum TautErrorCode {
    CommentsForbidden,
    InvalidNumber,
    UnescapedControlChar,
    InvalidEscape,
    InvalidHashId,
    MissingEofSentinel,
    UnexpectedToken,
    EmptyMultiline,
    DictAfterBody,
    EnvelopeOutOfOrder,
    TableCellCountMismatch,
    TrailingContentAfterEof,
    UnclosedContainer,
    UnterminatedString,
    UndefinedAlias,
    DuplicateAlias,
    DuplicateKey,
    DuplicateColumn,
    PathConflict,
    EmptyCursorTarget,
    TypeHintMismatch,
    Layer2InCoreMode,
    PatchOpInFullMode,
    InvalidBlobRef,
    InvalidPath,
    InvalidTableHeader,
    InvalidPatchTarget,
    MaxDepthExceeded,
}

impl TautErrorCode {
    pub fn as_str(&self) -> &'static str {
        match self {
            Self::CommentsForbidden => "COMMENTS_FORBIDDEN",
            Self::InvalidNumber => "INVALID_NUMBER",
            Self::UnescapedControlChar => "UNESCAPED_CONTROL_CHAR",
            Self::InvalidEscape => "INVALID_ESCAPE",
            Self::InvalidHashId => "INVALID_HASH_ID",
            Self::MissingEofSentinel => "MISSING_EOF_SENTINEL",
            Self::UnexpectedToken => "UNEXPECTED_TOKEN",
            Self::EmptyMultiline => "EMPTY_MULTILINE",
            Self::DictAfterBody => "DICT_AFTER_BODY",
            Self::EnvelopeOutOfOrder => "ENVELOPE_OUT_OF_ORDER",
            Self::TableCellCountMismatch => "TABLE_CELL_COUNT_MISMATCH",
            Self::TrailingContentAfterEof => "TRAILING_CONTENT_AFTER_EOF",
            Self::UnclosedContainer => "UNCLOSED_CONTAINER",
            Self::UnterminatedString => "UNTERMINATED_STRING",
            Self::UndefinedAlias => "UNDEFINED_ALIAS",
            Self::DuplicateAlias => "DUPLICATE_ALIAS",
            Self::DuplicateKey => "DUPLICATE_KEY",
            Self::DuplicateColumn => "DUPLICATE_COLUMN",
            Self::PathConflict => "PATH_CONFLICT",
            Self::EmptyCursorTarget => "EMPTY_CURSOR_TARGET",
            Self::TypeHintMismatch => "TYPE_HINT_MISMATCH",
            Self::Layer2InCoreMode => "LAYER2_IN_CORE_MODE",
            Self::PatchOpInFullMode => "PATCH_OP_IN_FULL_MODE",
            Self::InvalidBlobRef => "INVALID_BLOB_REF",
            Self::InvalidPath => "INVALID_PATH",
            Self::InvalidTableHeader => "INVALID_TABLE_HEADER",
            Self::InvalidPatchTarget => "INVALID_PATCH_TARGET",
            Self::MaxDepthExceeded => "MAX_DEPTH_EXCEEDED",
        }
    }
}

impl fmt::Display for TautErrorCode {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str(self.as_str())
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct TautError {
    pub code: TautErrorCode,
    pub message: String,
    pub offset: usize,
    pub line: usize,
    pub column: usize,
}

impl TautError {
    pub fn new(
        code: TautErrorCode,
        message: impl Into<String>,
        offset: usize,
        line: usize,
        column: usize,
    ) -> Self {
        Self {
            code,
            message: message.into(),
            offset,
            line,
            column,
        }
    }
}

impl fmt::Display for TautError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(
            f,
            "{} ({} at {}:{})",
            self.message, self.code, self.line, self.column
        )
    }
}

impl std::error::Error for TautError {}
