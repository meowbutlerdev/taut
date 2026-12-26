export type TautErrorCode =
  | "COMMENTS_FORBIDDEN"
  | "INVALID_NUMBER"
  | "UNESCAPED_CONTROL_CHAR"
  | "INVALID_ESCAPE"
  | "INVALID_HASH_ID"
  | "MISSING_EOF_SENTINEL"
  | "UNEXPECTED_TOKEN"
  | "EMPTY_MULTILINE"
  | "DICT_AFTER_BODY"
  | "ENVELOPE_OUT_OF_ORDER"
  | "TABLE_CELL_COUNT_MISMATCH"
  | "TRAILING_CONTENT_AFTER_EOF"
  | "UNCLOSED_CONTAINER"
  | "UNTERMINATED_STRING"
  | "UNDEFINED_ALIAS"
  | "DUPLICATE_ALIAS"
  | "DUPLICATE_KEY"
  | "DUPLICATE_COLUMN"
  | "PATH_CONFLICT"
  | "EMPTY_CURSOR_TARGET"
  | "TYPE_HINT_MISMATCH"
  | "LAYER2_IN_CORE_MODE"
  | "PATCH_OP_IN_FULL_MODE"
  | "INVALID_BLOB_REF"
  | "INVALID_PATH"
  | "INVALID_TABLE_HEADER"
  | "INVALID_PATCH_TARGET"
  | "MAX_DEPTH_EXCEEDED";

export class TautError extends SyntaxError {
  public readonly code: TautErrorCode;
  public readonly offset: number;
  public readonly line: number;
  public readonly column: number;

  constructor(
    code: TautErrorCode,
    message: string,
    offset: number,
    line: number,
    column: number,
  ) {
    super(`${message} (${code} at ${line}:${column})`);
    this.name = "TautError";
    this.code = code;
    this.offset = offset;
    this.line = line;
    this.column = column;
  }
}
