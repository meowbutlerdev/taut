package taut

import "fmt"

// ErrorCode identifies a specific TAUT syntax, semantic, or serialization error.
type ErrorCode string

const (
	ErrMissingEofSentinel    ErrorCode = "MISSING_EOF_SENTINEL"
	ErrTrailingContentAfter  ErrorCode = "TRAILING_CONTENT_AFTER_EOF"
	ErrCommentsForbidden     ErrorCode = "COMMENTS_FORBIDDEN"
	ErrEnvelopeOutOfOrder    ErrorCode = "ENVELOPE_OUT_OF_ORDER"
	ErrDictAfterBody         ErrorCode = "DICT_AFTER_BODY"
	ErrDuplicateAlias        ErrorCode = "DUPLICATE_ALIAS"
	ErrUndefinedAlias        ErrorCode = "UNDEFINED_ALIAS"
	ErrInvalidHashID         ErrorCode = "INVALID_HASH_ID"
	ErrDuplicateKey          ErrorCode = "DUPLICATE_KEY"
	ErrPathConflict          ErrorCode = "PATH_CONFLICT"
	ErrEmptyCursorTarget     ErrorCode = "EMPTY_CURSOR_TARGET"
	ErrTableCellCountMismatch ErrorCode = "TABLE_CELL_COUNT_MISMATCH"
	ErrDuplicateColumn       ErrorCode = "DUPLICATE_COLUMN"
	ErrTypeHintMismatch      ErrorCode = "TYPE_HINT_MISMATCH"
	ErrInvalidTableHeader    ErrorCode = "INVALID_TABLE_HEADER"
	ErrInvalidPath           ErrorCode = "INVALID_PATH"
	ErrInvalidNumber         ErrorCode = "INVALID_NUMBER"
	ErrUnterminatedString    ErrorCode = "UNTERMINATED_STRING"
	ErrInvalidEscape         ErrorCode = "INVALID_ESCAPE"
	ErrUnescapedControlChar  ErrorCode = "UNESCAPED_CONTROL_CHAR"
	ErrUnclosedContainer     ErrorCode = "UNCLOSED_CONTAINER"
	ErrEmptyMultiline        ErrorCode = "EMPTY_MULTILINE"
	ErrUnexpectedToken       ErrorCode = "UNEXPECTED_TOKEN"
	ErrLayer2InCoreMode      ErrorCode = "LAYER2_IN_CORE_MODE"
	ErrPatchOpInFullMode     ErrorCode = "PATCH_OP_IN_FULL_MODE"
	ErrInvalidPatchTarget    ErrorCode = "INVALID_PATCH_TARGET"
	ErrInvalidBlobRef        ErrorCode = "INVALID_BLOB_REF"
	ErrMaxDepthExceeded      ErrorCode = "MAX_DEPTH_EXCEEDED"
)

// Error represents a structured TAUT parse, patch, or serialization error.
type Error struct {
	Code    ErrorCode
	Message string
	Offset  int
	Line    int
	Col     int
}

func newError(code ErrorCode, msg string, offset, line, col int) *Error {
	return &Error{
		Code:    code,
		Message: msg,
		Offset:  offset,
		Line:    line,
		Col:     col,
	}
}

func (e *Error) Error() string {
	return fmt.Sprintf("%s (%s at %d:%d)", e.Message, e.Code, e.Line, e.Col)
}
