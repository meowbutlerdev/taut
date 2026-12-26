from __future__ import annotations

from typing import Literal

TautErrorCode = Literal[
    "COMMENTS_FORBIDDEN",
    "INVALID_NUMBER",
    "UNESCAPED_CONTROL_CHAR",
    "INVALID_ESCAPE",
    "INVALID_HASH_ID",
    "MISSING_EOF_SENTINEL",
    "UNEXPECTED_TOKEN",
    "EMPTY_MULTILINE",
    "DICT_AFTER_BODY",
    "ENVELOPE_OUT_OF_ORDER",
    "TABLE_CELL_COUNT_MISMATCH",
    "TRAILING_CONTENT_AFTER_EOF",
    "UNCLOSED_CONTAINER",
    "UNTERMINATED_STRING",
    "UNDEFINED_ALIAS",
    "DUPLICATE_ALIAS",
    "DUPLICATE_KEY",
    "DUPLICATE_COLUMN",
    "PATH_CONFLICT",
    "EMPTY_CURSOR_TARGET",
    "TYPE_HINT_MISMATCH",
    "LAYER2_IN_CORE_MODE",
    "PATCH_OP_IN_FULL_MODE",
    "INVALID_BLOB_REF",
    "INVALID_PATH",
    "INVALID_TABLE_HEADER",
    "INVALID_PATCH_TARGET",
    "MAX_DEPTH_EXCEEDED",
]


class TautError(ValueError):
    """Syntax or semantic error raised while parsing or patching TAUT documents."""

    code: TautErrorCode
    offset: int
    line: int
    column: int

    def __init__(
        self,
        code: TautErrorCode,
        message: str,
        offset: int,
        line: int,
        column: int,
    ) -> None:
        super().__init__(f"{message} ({code} at {line}:{column})")
        self.code = code
        self.offset = offset
        self.line = line
        self.column = column
