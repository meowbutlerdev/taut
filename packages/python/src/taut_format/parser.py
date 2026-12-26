from __future__ import annotations

import math
import re
from dataclasses import dataclass
from typing import Any, Literal, NoReturn

from .errors import TautError, TautErrorCode
from .types import (
    JsonValue,
    ParseResult,
    RecoveryResult,
    TautArray,
    TautBlobRef,
    TautColumnDef,
    TautMeta,
    TautObject,
    TautTypeCode,
    TautValue,
)


class _AbsentType:
    __slots__ = ()

    def __repr__(self) -> str:
        return "ABSENT"


ABSENT = _AbsentType()


@dataclass(frozen=True, slots=True)
class PathSegment:
    key: str
    cursor: bool


@dataclass(frozen=True, slots=True)
class SetKvOp:
    path: tuple[PathSegment, ...]
    key: str
    value: TautValue
    op: Literal["set_kv"] = "set_kv"


@dataclass(frozen=True, slots=True)
class DelKeyOp:
    path: tuple[PathSegment, ...]
    key: str
    op: Literal["del_key"] = "del_key"


@dataclass(frozen=True, slots=True)
class DelSectionOp:
    path: tuple[PathSegment, ...]
    op: Literal["del_section"] = "del_section"


@dataclass(frozen=True, slots=True)
class UpsertRowOp:
    path: tuple[PathSegment, ...]
    columns: tuple[TautColumnDef, ...]
    cells: tuple[TautValue | _AbsentType, ...]
    op: Literal["upsert_row"] = "upsert_row"


@dataclass(frozen=True, slots=True)
class DelRowOp:
    path: tuple[PathSegment, ...]
    pk_columns: tuple[str, ...]
    pk_values: tuple[TautValue, ...]
    op: Literal["del_row"] = "del_row"


PatchOp = SetKvOp | DelKeyOp | DelSectionOp | UpsertRowOp | DelRowOp


@dataclass(frozen=True, slots=True)
class InternalParseOutput:
    value: TautValue | None
    meta: TautMeta
    truncated: bool
    truncated_at: int | None
    active_section: str | None
    warnings: list[str]
    patch_ops: list[PatchOp]
    error: TautError | None


_VALID_TYPE_CODES: frozenset[str] = frozenset({"i", "n", "s", "b", "a", "o"})
_HEX4_RE = re.compile(r"^[0-9A-Fa-f]{4}$")
_MAX_NESTING_DEPTH = 128


def is_blob_ref(val: Any) -> bool:
    return isinstance(val, dict) and val.get("kind") == "blob_ref"


def _is_ident_start(ch: int) -> bool:
    return (65 <= ch <= 90) or (97 <= ch <= 122) or ch == 95


def _is_key_cont(ch: int) -> bool:
    return _is_ident_start(ch) or (48 <= ch <= 57) or ch == 45


def _is_val_cont(ch: int) -> bool:
    return _is_key_cont(ch) or ch == 46 or ch == 47 or ch == 58


def _is_blob_id_char(ch: int) -> bool:
    return _is_key_cont(ch) or ch == 46 or ch == 47


def _is_base36_lower(ch: int) -> bool:
    return (48 <= ch <= 57) or (97 <= ch <= 122)


def _is_digit(ch: int) -> bool:
    return 48 <= ch <= 57


def _is_hws(ch: int) -> bool:
    return ch == 32 or ch == 9


def _is_line_end(ch: int) -> bool:
    return ch == 10 or ch == 13


def _format_path_label(segs: list[PathSegment] | tuple[PathSegment, ...]) -> str:
    return ".".join(f"{s.key}{'[]' if s.cursor else ''}" for s in segs)


def _is_number(val: Any) -> bool:
    return isinstance(val, (int, float)) and not isinstance(val, bool)


def _is_int_value(val: Any) -> bool:
    if isinstance(val, bool):
        return False
    if isinstance(val, int):
        return True
    if isinstance(val, float):
        return math.isfinite(val) and val.is_integer()
    return False


def _validate_type_hint(col: TautColumnDef, val: TautValue | _AbsentType) -> bool:
    if col.type_code is None:
        return True
    if val is ABSENT or val is None:
        return col.nullable
    tc = col.type_code
    if tc == "i":
        return _is_int_value(val)
    if tc == "n":
        return _is_number(val) and math.isfinite(val)  # type: ignore[arg-type]
    if tc == "s":
        return isinstance(val, str)
    if tc == "b":
        return isinstance(val, bool)
    if tc == "a":
        return isinstance(val, list)
    if tc == "o":
        return isinstance(val, dict) and not is_blob_ref(val)
    return False


class _Scanner:
    def __init__(self, src: str, core_only: bool, recover_mode: bool) -> None:
        self.src = src
        self.length = len(src)
        self.core_only = core_only
        self.recover_mode = recover_mode

        self.pos = 0
        self.line = 1
        self.col = 1
        self.inline_depth = 0

        self.meta: TautMeta = {}
        self.dict: dict[str, str] = {}
        self.warnings: list[str] = []
        self.patch_ops: list[PatchOp] = []
        self.explicitly_opened: set[int] = set()
        self.table_schemas: dict[int, list[TautColumnDef]] = {}

        self.root_value: TautValue | None = None
        self.has_root_value = False
        self.root_kind: Literal["none", "object", "array", "scalar"] = "none"

        self.phase: Literal["envelope", "dict", "body", "eof"] = "envelope"
        self.mode: Literal["object", "table"] = "object"
        self.active_object: TautObject | None = None
        self.active_table: TautArray | None = None
        self.active_columns: list[TautColumnDef] = []
        self.active_path: list[PathSegment] = []
        self.active_section: str | None = None

    @property
    def is_patch_mode(self) -> bool:
        return self.meta.get("mode") == "patch"

    def fail(self, code: TautErrorCode, message: str) -> NoReturn:
        raise TautError(code, message, self.pos, self.line, self.col)

    def peek(self) -> int:
        return ord(self.src[self.pos]) if self.pos < self.length else -1

    def advance(self) -> int:
        ch = ord(self.src[self.pos])
        self.pos += 1
        if ch == 10:
            self.line += 1
            self.col = 1
        else:
            self.col += 1
        return ch

    def skip_hws(self) -> None:
        while self.pos < self.length and _is_hws(ord(self.src[self.pos])):
            self.advance()

    def consume_line_end(self) -> bool:
        self.skip_hws()
        if self.pos >= self.length:
            return False
        ch = ord(self.src[self.pos])
        if ch == 13:
            self.advance()
            if self.pos < self.length and ord(self.src[self.pos]) == 10:
                self.advance()
            return True
        if ch == 10:
            self.advance()
            return True
        self.fail("UNEXPECTED_TOKEN", f"Expected end of line, got '{chr(ch)}'")

    def ensure_root_object(self) -> TautObject:
        if self.root_kind == "none":
            obj: TautObject = {}
            self.root_value = obj
            self.root_kind = "object"
            self.has_root_value = True
            return obj
        if self.root_kind != "object" or not isinstance(self.root_value, dict):
            self.fail("PATH_CONFLICT", "Cannot mix root object keys/sections with non-object root")
        return self.root_value

    def ensure_root_array(self) -> TautArray:
        if self.root_kind == "none":
            arr: TautArray = []
            self.root_value = arr
            self.root_kind = "array"
            self.has_root_value = True
            return arr
        if self.root_kind != "array" or not isinstance(self.root_value, list):
            self.fail("PATH_CONFLICT", "Cannot mix root array with non-array root")
        return self.root_value

    def run(self) -> InternalParseOutput:
        saw_eof_sentinel = False

        while self.pos < self.length:
            line_start_pos = self.pos
            self.skip_hws()

            if self.pos >= self.length:
                break

            ch = self.peek()

            if _is_line_end(ch):
                self.consume_line_end()
                continue

            if ch == 35 or ch == 59:
                return self._handle_error(
                    TautError("COMMENTS_FORBIDDEN", "Comments are forbidden in TAUT", self.pos, self.line, self.col),
                    line_start_pos,
                )
            if ch == 47 and self.pos + 1 < self.length and ord(self.src[self.pos + 1]) == 47:
                return self._handle_error(
                    TautError("COMMENTS_FORBIDDEN", "Comments are forbidden in TAUT", self.pos, self.line, self.col),
                    line_start_pos,
                )

            if saw_eof_sentinel:
                return self._handle_error(
                    TautError(
                        "TRAILING_CONTENT_AFTER_EOF",
                        "Unexpected content after @. EOF sentinel",
                        self.pos,
                        self.line,
                        self.col,
                    ),
                    line_start_pos,
                )

            try:
                if ch == 37:  # %
                    if self.phase != "envelope":
                        self.fail(
                            "ENVELOPE_OUT_OF_ORDER",
                            "Envelope directives (%) must appear at the top of the document",
                        )
                    self._parse_envelope_line()
                    continue

                if ch == 36 and self.phase in ("envelope", "dict"):  # $
                    self.phase = "dict"
                    self._parse_dict_line()
                    continue

                if ch == 36 and self.phase == "body" and self.mode != "table":
                    self.fail(
                        "DICT_AFTER_BODY",
                        "Dictionary definitions ($) are not allowed after the body begins",
                    )

                if ch == 64:  # @
                    self.phase = "body"
                    is_eof = self._parse_at_line()
                    if is_eof:
                        saw_eof_sentinel = True
                        self.phase = "eof"
                        self.active_section = None
                    continue

                self.phase = "body"
                if self.mode == "table":
                    self._parse_table_row_or_patch_delete()
                else:
                    if self.active_object is None and not self.is_patch_mode:
                        self.active_object = self.ensure_root_object()
                        self.active_path = []
                    if ch == 126:  # ~
                        self._parse_patch_delete_key()
                    else:
                        self._parse_kv_line()
            except TautError as err:
                return self._handle_error(err, line_start_pos)

        if not saw_eof_sentinel:
            if self.recover_mode:
                return InternalParseOutput(
                    value=self.root_value if self.has_root_value else (None if self.is_patch_mode else {}),
                    meta=self.meta,
                    truncated=True,
                    truncated_at=self.pos,
                    active_section=self.active_section,
                    warnings=self.warnings,
                    patch_ops=self.patch_ops,
                    error=None,
                )
            err = TautError(
                "MISSING_EOF_SENTINEL",
                "Document terminated without @. EOF sentinel",
                self.pos,
                self.line,
                self.col,
            )
            return InternalParseOutput(
                value=None,
                meta=self.meta,
                truncated=True,
                truncated_at=self.pos,
                active_section=self.active_section,
                warnings=self.warnings,
                patch_ops=self.patch_ops,
                error=err,
            )

        if not self.has_root_value:
            self.root_value = {}
            self.has_root_value = True

        count_meta = self.meta.get("count")
        if isinstance(count_meta, dict) and isinstance(self.root_value, dict):
            for count_path, expected_count in count_meta.items():
                target = self._lookup_count_target(count_path)
                if isinstance(target, list) and len(target) != expected_count:
                    self.warnings.append(
                        f"Count mismatch for '{count_path}': expected {expected_count}, got {len(target)}"
                    )

        return InternalParseOutput(
            value=self.root_value,
            meta=self.meta,
            truncated=False,
            truncated_at=None,
            active_section=None,
            warnings=self.warnings,
            patch_ops=self.patch_ops,
            error=None,
        )

    def _lookup_count_target(self, dot_path: str) -> Any:
        if not isinstance(self.root_value, dict):
            return None
        cur: Any = self.root_value
        for part in dot_path.split("."):
            if not isinstance(cur, dict):
                return None
            cur = cur.get(part)
        return cur

    def _handle_error(self, err: TautError, line_start_pos: int) -> InternalParseOutput:
        if self.recover_mode and self._is_eof_truncation(err, line_start_pos):
            return InternalParseOutput(
                value=self.root_value if self.has_root_value else {},
                meta=self.meta,
                truncated=True,
                truncated_at=line_start_pos,
                active_section=self.active_section,
                warnings=self.warnings,
                patch_ops=self.patch_ops,
                error=None,
            )
        return InternalParseOutput(
            value=None,
            meta=self.meta,
            truncated=False,
            truncated_at=None,
            active_section=self.active_section,
            warnings=self.warnings,
            patch_ops=self.patch_ops,
            error=err,
        )

    def _is_eof_truncation(self, err: TautError, line_start_pos: int) -> bool:
        if err.code in ("UNTERMINATED_STRING", "MISSING_EOF_SENTINEL", "UNCLOSED_CONTAINER"):
            return self.pos >= self.length
        rest_has_newline = ("\n" in self.src[line_start_pos:]) or ("\r" in self.src[line_start_pos:])
        return (not rest_has_newline) and self.pos >= self.length

    def _parse_envelope_line(self) -> None:
        self.advance()  # '%'
        directive = self._read_bare_key()
        if not _is_hws(self.peek()):
            self.fail("UNEXPECTED_TOKEN", "Expected space after envelope directive")
        self.skip_hws()

        if directive == "count":
            start = self.pos
            while (
                self.pos < self.length
                and not _is_hws(self.peek())
                and not _is_line_end(self.peek())
                and self.peek() != 61
            ):
                self.advance()
            path_str = self.src[start : self.pos]
            if self.peek() != 61:
                self.fail("UNEXPECTED_TOKEN", "Expected '=' in %count directive")
            self.advance()  # '='
            count_val = self._read_number()
            if not _is_int_value(count_val) or count_val < 0:
                self.fail("INVALID_NUMBER", "%count expects a non-negative integer")
            if "count" not in self.meta:
                self.meta["count"] = {}
            self.meta["count"][path_str] = int(count_val)
            self.consume_line_end()
            return

        val = self._read_inline_value()
        self.consume_line_end()

        if directive == "mode":
            if val not in ("full", "patch"):
                self.fail("UNEXPECTED_TOKEN", f"Invalid %mode value: {val}")
            if self.core_only and val == "patch":
                self.fail("PATCH_OP_IN_FULL_MODE", "%mode patch is not permitted in strict Core mode")
            self.meta["mode"] = val
        elif directive == "v":
            if not _is_number(val):
                self.fail("INVALID_NUMBER", "%v expects a number")
            self.meta["v"] = val
        elif directive == "schema" and isinstance(val, str):
            self.meta["schema"] = val
        elif directive == "src" and isinstance(val, str):
            self.meta["src"] = val
        else:
            self.meta[directive] = val

    def _parse_dict_line(self) -> None:
        self.advance()  # '$'
        hash_id = self._read_hash_id()
        if hash_id in self.dict:
            self.fail("DUPLICATE_ALIAS", f"Duplicate dictionary alias '${hash_id}'")
        if not _is_hws(self.peek()):
            self.fail("UNEXPECTED_TOKEN", "Expected space after dictionary alias")
        self.skip_hws()
        if self.peek() != 34:
            self.fail("UNEXPECTED_TOKEN", "Dictionary value must be a quoted string")
        str_val = self._read_quoted_string()
        self.consume_line_end()
        self.dict[hash_id] = str_val

    def _parse_at_line(self) -> bool:
        self.advance()  # '@'
        nxt = self.peek()

        # 1. "@." EOF Sentinel
        if nxt == 46:  # '.'
            self.advance()
            self.skip_hws()
            if self.pos < self.length:
                if _is_line_end(self.peek()):
                    self.consume_line_end()
                else:
                    self.fail("TRAILING_CONTENT_AFTER_EOF", "Unexpected token on @. EOF line")
            return True

        # 2. "@= <value | multiline>"
        if nxt == 61:  # '='
            self.advance()
            if self.has_root_value:
                self.fail("PATH_CONFLICT", "@= root value cannot appear after other root entries")
            if not _is_hws(self.peek()):
                self.fail("UNEXPECTED_TOKEN", "Expected space after @=")
            self.skip_hws()
            if self.peek() == 124:  # '|'
                self.active_section = "@="
                self.root_value = self._read_multiline()
            else:
                val = self._read_inline_value()
                self.consume_line_end()
                self.root_value = val
            self.has_root_value = True
            self.root_kind = "scalar"
            self.mode = "object"
            self.active_object = None
            return False

        # 3. "@[...]" root directives
        if nxt == 91:  # '['
            second = ord(self.src[self.pos + 1]) if self.pos + 1 < self.length else -1
            third = ord(self.src[self.pos + 2]) if self.pos + 2 < self.length else -1

            if second == 93:  # ']'
                self.advance()  # '['
                self.advance()  # ']'
                if self.peek() == 46:  # '.'
                    self.advance()
                    segs = self._read_path()
                    root_arr = self.ensure_root_array()
                    if not root_arr:
                        self.fail(
                            "EMPTY_CURSOR_TARGET",
                            "Root array cursor '@[]' referenced before any element was appended",
                        )
                    last_elem = root_arr[-1]
                    if not isinstance(last_elem, dict) or is_blob_ref(last_elem):
                        self.fail("PATH_CONFLICT", "Active element of root '@[]' is not an object")
                    after = self.peek()
                    if after == 91:  # '['
                        sub2 = ord(self.src[self.pos + 1]) if self.pos + 1 < self.length else -1
                        sub3 = ord(self.src[self.pos + 2]) if self.pos + 2 < self.length else -1
                        if sub2 == 43 and sub3 == 93:  # '[+]'
                            self.advance()
                            self.advance()
                            self.advance()
                            self.consume_line_end()
                            arr, cols = self._resolve_table_resume_target_from(last_elem, segs)
                            self.active_path = segs
                            self.active_section = f"[].{_format_path_label(segs)}"
                            self.mode = "table"
                            self.active_table = arr
                            self.active_columns = cols
                            self.active_object = None
                            return False
                        if sub2 == 46 and sub3 == 93:  # '[.]'
                            self.advance()
                            self.advance()
                            self.advance()
                            self.consume_line_end()
                            self.active_path = segs
                            self.active_section = f"[].{_format_path_label(segs)}"
                            self.mode = "object"
                            self.active_table = None
                            self.active_object = self._resolve_current_elem_target_from(last_elem, segs)
                            return False
                        cols = self._read_table_header()
                        self.active_path = segs
                        self.active_section = f"[].{_format_path_label(segs)}"
                        self.mode = "table"
                        self.active_columns = cols
                        self.active_object = None
                        self.active_table = self._resolve_table_target_from(last_elem, segs)
                        self.table_schemas[id(self.active_table)] = cols
                        return False
                    self.consume_line_end()
                    self.active_path = segs
                    self.active_section = f"[].{_format_path_label(segs)}"
                    self.mode = "object"
                    self.active_table = None
                    self.active_object = self._resolve_object_or_cursor_target_from(last_elem, segs)
                    return False

                # "@[]" root array cursor append
                self.consume_line_end()
                root_arr = self.ensure_root_array()
                elem: TautObject = {}
                root_arr.append(elem)
                self.mode = "object"
                self.active_object = elem
                self.active_table = None
                self.active_path = []
                self.active_section = "[]"
                return False

            # "@[+]" root table resume (v1.1)
            if second == 43 and third == 93:
                self.advance()
                self.advance()
                self.advance()
                self.consume_line_end()
                if self.root_kind != "array" or not isinstance(self.root_value, list):
                    self.fail("EMPTY_CURSOR_TARGET", "Root table resume '@[+]' requires an existing root table")
                cols = self.table_schemas.get(id(self.root_value))
                if cols is None:
                    self.fail(
                        "EMPTY_CURSOR_TARGET",
                        "Root table resume '@[+]' referenced before '@[cols]' was declared",
                    )
                self.mode = "table"
                self.active_table = self.root_value
                self.active_columns = cols
                self.active_object = None
                self.active_path = []
                self.active_section = "[]"
                return False

            # "@[.]" root current-row extension (v1.1)
            if second == 46 and third == 93:
                self.advance()
                self.advance()
                self.advance()
                self.consume_line_end()
                if self.root_kind != "array" or not isinstance(self.root_value, list):
                    self.fail(
                        "EMPTY_CURSOR_TARGET",
                        "Root current-row extension '@[.]' requires a non-empty root array",
                    )
                if not self.root_value:
                    self.fail("EMPTY_CURSOR_TARGET", "Root current-row extension '@[.]' has no active element")
                last_elem = self.root_value[-1]
                if not isinstance(last_elem, dict) or is_blob_ref(last_elem):
                    self.fail("PATH_CONFLICT", "Active element of root array is not an object")
                self.mode = "object"
                self.active_object = last_elem
                self.active_table = None
                self.active_path = []
                self.active_section = "[]"
                return False

            # "@[cols]" root table
            cols = self._read_table_header()
            root_arr = self.ensure_root_array()
            self.table_schemas[id(root_arr)] = cols
            self.mode = "table"
            self.active_table = root_arr
            self.active_object = None
            self.active_columns = cols
            self.active_path = []
            self.active_section = "[]"
            return False

        # 4. "@path..."
        segs = self._read_path()
        after = self.peek()

        # 4a. "@path[cols]", "@path[+]", "@path[.]"
        if after == 91:  # '['
            sub2 = ord(self.src[self.pos + 1]) if self.pos + 1 < self.length else -1
            sub3 = ord(self.src[self.pos + 2]) if self.pos + 2 < self.length else -1

            if sub2 == 43 and sub3 == 93:  # '[+]'
                self.advance()
                self.advance()
                self.advance()
                self.consume_line_end()
                arr, cols = self._resolve_table_resume_target_from(self.ensure_root_object(), segs)
                self.active_path = segs
                self.active_section = _format_path_label(segs)
                self.mode = "table"
                self.active_table = arr
                self.active_columns = cols
                self.active_object = None
                return False

            if sub2 == 46 and sub3 == 93:  # '[.]'
                self.advance()
                self.advance()
                self.advance()
                self.consume_line_end()
                self.active_path = segs
                self.active_section = _format_path_label(segs)
                self.mode = "object"
                self.active_table = None
                self.active_object = self._resolve_current_elem_target_from(self.ensure_root_object(), segs)
                return False

            cols = self._read_table_header()
            self.active_path = segs
            self.active_section = _format_path_label(segs)
            self.mode = "table"
            self.active_columns = cols
            self.active_object = None
            if self.is_patch_mode:
                self.active_table = None
            else:
                self.active_table = self._resolve_table_target_from(self.ensure_root_object(), segs)
                self.table_schemas[id(self.active_table)] = cols
            return False

        # 4b. "@path ~" Layer 2 Patch section delete
        if _is_hws(after):
            self.skip_hws()
            if self.peek() == 126:  # '~'
                if not self.is_patch_mode:
                    self.fail(
                        "PATCH_OP_IN_FULL_MODE",
                        "Section deletion (@path ~) is only valid in %mode patch",
                    )
                self.advance()
                self.consume_line_end()
                self.patch_ops.append(DelSectionOp(path=tuple(segs)))
                self.mode = "object"
                self.active_object = None
                self.active_table = None
                self.active_path = segs
                self.active_section = _format_path_label(segs)
                return False

        # 4c. "@path" or "@path[]"
        self.consume_line_end()
        self.active_path = segs
        self.active_section = _format_path_label(segs)
        self.mode = "object"
        self.active_table = None
        if self.is_patch_mode:
            self.active_object = None
        else:
            self.active_object = self._resolve_object_or_cursor_target_from(self.ensure_root_object(), segs)
        return False

    def _resolve_table_resume_target_from(
        self, base: TautObject, segs: list[PathSegment]
    ) -> tuple[TautArray, list[TautColumnDef]]:
        parent = self._resolve_parent_object_from(base, segs)
        last = segs[-1]
        if last.cursor:
            self.fail(
                "INVALID_PATH",
                "Table resume '[+]' cannot directly follow '[]' cursor without a property name",
            )
        if last.key not in parent:
            self.fail(
                "EMPTY_CURSOR_TARGET",
                f"Table resume '@{_format_path_label(segs)}[+]' referenced before table was declared",
            )
        existing = parent[last.key]
        if not isinstance(existing, list):
            self.fail(
                "PATH_CONFLICT",
                f"Table resume '@{_format_path_label(segs)}[+]' conflicts with non-array value",
            )
        cols = self.table_schemas.get(id(existing))
        if cols is None:
            self.fail(
                "EMPTY_CURSOR_TARGET",
                f"Table resume '@{_format_path_label(segs)}[+]' requires an existing table schema",
            )
        return existing, cols

    def _resolve_current_elem_target_from(self, base: TautObject, segs: list[PathSegment]) -> TautObject:
        parent = self._resolve_parent_object_from(base, segs)
        last = segs[-1]
        if last.cursor:
            self.fail(
                "INVALID_PATH",
                "Current-row extension '[.]' cannot directly follow '[]' cursor without a property name",
            )
        if last.key not in parent:
            self.fail(
                "EMPTY_CURSOR_TARGET",
                f"Current-row extension '@{_format_path_label(segs)}[.]' referenced before any element was appended",
            )
        existing = parent[last.key]
        if not isinstance(existing, list) or len(existing) == 0:
            self.fail(
                "EMPTY_CURSOR_TARGET",
                f"Current-row extension '@{_format_path_label(segs)}[.]' has no active element",
            )
        last_elem = existing[-1]
        if not isinstance(last_elem, dict) or is_blob_ref(last_elem):
            self.fail("PATH_CONFLICT", f"Active element of '@{_format_path_label(segs)}' is not an object")
        return last_elem

    def _resolve_parent_object_from(self, base: TautObject, segs: list[PathSegment]) -> TautObject:
        cur = base
        for seg in segs[:-1]:
            if seg.cursor:
                if seg.key not in cur:
                    self.fail(
                        "EMPTY_CURSOR_TARGET",
                        f"Array cursor '{seg.key}[]' referenced before any element was appended",
                    )
                existing = cur[seg.key]
                if not isinstance(existing, list) or len(existing) == 0:
                    self.fail("EMPTY_CURSOR_TARGET", f"Array cursor '{seg.key}[]' has no active element")
                last_elem = existing[-1]
                if not isinstance(last_elem, dict) or is_blob_ref(last_elem):
                    self.fail("PATH_CONFLICT", f"Active element of '{seg.key}[]' is not an object")
                cur = last_elem
            else:
                if seg.key not in cur:
                    next_obj: TautObject = {}
                    cur[seg.key] = next_obj
                    cur = next_obj
                else:
                    existing = cur[seg.key]
                    if not isinstance(existing, dict) or is_blob_ref(existing):
                        self.fail("PATH_CONFLICT", f"Path segment '{seg.key}' conflicts with non-object value")
                    cur = existing
        return cur

    def _resolve_object_or_cursor_target_from(self, base: TautObject, segs: list[PathSegment]) -> TautObject:
        parent = self._resolve_parent_object_from(base, segs)
        last = segs[-1]

        if last.cursor:
            if last.key not in parent:
                arr: TautArray = []
                parent[last.key] = arr
            else:
                existing = parent[last.key]
                if not isinstance(existing, list):
                    self.fail("PATH_CONFLICT", f"Path '{last.key}[]' conflicts with non-array value")
                arr = existing
            elem: TautObject = {}
            arr.append(elem)
            self.explicitly_opened.add(id(elem))
            return elem

        if last.key not in parent:
            obj: TautObject = {}
            parent[last.key] = obj
            self.explicitly_opened.add(id(obj))
            return obj

        existing = parent[last.key]
        if not isinstance(existing, dict) or is_blob_ref(existing):
            self.fail("PATH_CONFLICT", f"Section '@{last.key}' conflicts with existing non-object value")
        if id(existing) in self.explicitly_opened:
            self.fail("DUPLICATE_KEY", f"Duplicate section '@{_format_path_label(segs)}'")
        self.explicitly_opened.add(id(existing))
        return existing

    def _resolve_table_target_from(self, base: TautObject, segs: list[PathSegment]) -> TautArray:
        parent = self._resolve_parent_object_from(base, segs)
        last = segs[-1]
        if last.cursor:
            self.fail("INVALID_PATH", "Table header cannot directly follow '[]' cursor without a property name")
        if last.key in parent:
            self.fail("PATH_CONFLICT", f"Table '@{_format_path_label(segs)}' conflicts with existing property")
        arr: TautArray = []
        parent[last.key] = arr
        return arr

    def _parse_kv_line(self) -> None:
        key = self._read_key()
        if not _is_hws(self.peek()):
            self.fail("UNEXPECTED_TOKEN", f"Expected space after key '{key}'")
        self.skip_hws()

        if self.peek() == 124:  # '|'
            prev_section = self.active_section
            self.active_section = f"{prev_section}.{key}" if prev_section is not None else key
            val: TautValue = self._read_multiline()
            if self.pos < self.length:
                self.active_section = prev_section
        else:
            val = self._read_inline_value()
            got_end = self.consume_line_end()
            if not got_end and self.recover_mode:
                self.fail("MISSING_EOF_SENTINEL", "Truncated kv_line at EOF")

        if self.is_patch_mode:
            self.patch_ops.append(SetKvOp(path=tuple(self.active_path), key=key, value=val))
            return

        target = self.active_object
        assert target is not None
        if key in target:
            self.fail("DUPLICATE_KEY", f"Duplicate key '{key}'")
        target[key] = val

    def _parse_patch_delete_key(self) -> None:
        if not self.is_patch_mode:
            self.fail("PATCH_OP_IN_FULL_MODE", "Key deletion (~key) is only valid in %mode patch")
        self.advance()  # '~'
        key = self._read_key()
        self.consume_line_end()
        self.patch_ops.append(DelKeyOp(path=tuple(self.active_path), key=key))

    def _parse_table_row_or_patch_delete(self) -> None:
        if self.is_patch_mode and self.peek() == 126:  # '~'
            next_after_tilde = ord(self.src[self.pos + 1]) if self.pos + 1 < self.length else -1
            if next_after_tilde != -1 and not _is_hws(next_after_tilde) and not _is_line_end(next_after_tilde):
                self.advance()  # '~'
                pk_cols = [c.name for c in self.active_columns if c.is_primary_key]
                if not pk_cols:
                    self.fail(
                        "INVALID_PATCH_TARGET",
                        "Patch row deletion requires at least one primary key (!) column",
                    )
                pk_vals: list[TautValue] = []
                for i in range(len(pk_cols)):
                    if i > 0:
                        if not _is_hws(self.peek()):
                            self.fail("TABLE_CELL_COUNT_MISMATCH", "Expected space between composite PK values")
                        self.skip_hws()
                    pk_vals.append(self._read_inline_value())
                self.consume_line_end()
                self.patch_ops.append(
                    DelRowOp(
                        path=tuple(self.active_path),
                        pk_columns=tuple(pk_cols),
                        pk_values=tuple(pk_vals),
                    )
                )
                return

        cells: list[TautValue | _AbsentType] = []
        col_count = len(self.active_columns)

        for i in range(col_count):
            if i > 0:
                if not _is_hws(self.peek()):
                    if self.pos >= self.length and self.recover_mode:
                        self.fail("MISSING_EOF_SENTINEL", "Truncated table row")
                    self.fail(
                        "TABLE_CELL_COUNT_MISMATCH",
                        f"Expected {col_count} cells in table row, got {i}",
                    )
                self.skip_hws()
                if self.pos >= self.length or _is_line_end(self.peek()):
                    self.fail(
                        "TABLE_CELL_COUNT_MISMATCH",
                        f"Expected {col_count} cells in table row, got {i}",
                    )

            if self.peek() == 126:  # '~'
                self.advance()
                cells.append(ABSENT)
            else:
                cells.append(self._read_inline_value())

        self.skip_hws()
        if self.pos < self.length and not _is_line_end(self.peek()):
            self.fail(
                "TABLE_CELL_COUNT_MISMATCH",
                f"Too many cells in table row (expected {col_count})",
            )
        got_nl = self.consume_line_end()
        if not got_nl and self.recover_mode:
            self.fail("MISSING_EOF_SENTINEL", "Truncated table row without newline")

        for col, cell_val in zip(self.active_columns, cells):
            if not _validate_type_hint(col, cell_val):
                suffix = "?" if col.nullable else ""
                self.fail(
                    "TYPE_HINT_MISMATCH",
                    f"Column '{col.name}' expects type '{col.type_code}{suffix}'",
                )

        if self.is_patch_mode:
            self.patch_ops.append(
                UpsertRowOp(
                    path=tuple(self.active_path),
                    columns=tuple(self.active_columns),
                    cells=tuple(cells),
                )
            )
            return

        row_obj: TautObject = {}
        for col, cell_val in zip(self.active_columns, cells):
            if cell_val is not ABSENT:
                row_obj[col.name] = cell_val  # type: ignore[assignment]
        assert self.active_table is not None
        self.active_table.append(row_obj)

    def _read_multiline(self) -> str:
        self.advance()  # '|'
        got_open_nl = self.consume_line_end()
        if not got_open_nl:
            self.fail("EMPTY_MULTILINE", "Multiline opener '|' must be followed by a newline")

        lines: list[str] = []
        while self.pos < self.length:
            saved_pos = self.pos
            saved_line = self.line
            saved_col = self.col

            self.skip_hws()
            if self.pos >= self.length or self.peek() != 124:
                self.pos = saved_pos
                self.line = saved_line
                self.col = saved_col
                break

            self.advance()  # '|'
            content_start = self.pos
            while self.pos < self.length and not _is_line_end(self.peek()):
                self.advance()
            line_text = self.src[content_start : self.pos]

            if self.pos >= self.length:
                if self.recover_mode:
                    if lines:
                        return "\n".join(lines)
                    self.fail("MISSING_EOF_SENTINEL", "Truncated multiline block")
                self.fail("MISSING_EOF_SENTINEL", "Multiline line missing trailing newline")

            if ord(self.src[self.pos]) == 13:
                self.advance()
                if self.pos < self.length and ord(self.src[self.pos]) == 10:
                    self.advance()
            elif ord(self.src[self.pos]) == 10:
                self.advance()

            lines.append(line_text)

        if not lines:
            self.fail("EMPTY_MULTILINE", "Multiline block must contain at least one '|' line")

        return "\n".join(lines)

    def _read_path(self) -> list[PathSegment]:
        segs: list[PathSegment] = []
        while True:
            key = self._read_key()
            cursor = False
            if self.peek() == 91 and self.pos + 1 < self.length and ord(self.src[self.pos + 1]) == 93:
                self.advance()
                self.advance()
                cursor = True
            segs.append(PathSegment(key=key, cursor=cursor))
            if self.peek() == 46:
                self.advance()
                continue
            break
        return segs

    def _read_table_header(self) -> list[TautColumnDef]:
        self.advance()  # '['
        cols: list[TautColumnDef] = []
        seen: set[str] = set()

        self.skip_hws()
        if self.peek() == 93:
            self.fail("INVALID_TABLE_HEADER", "Table header must declare at least one column")

        while self.pos < self.length:
            name = self._read_key()
            if name in seen:
                self.fail("DUPLICATE_COLUMN", f"Duplicate column '{name}' in table header")
            seen.add(name)

            is_pk = False
            if self.peek() == 33:  # '!'
                self.advance()
                is_pk = True

            type_code: TautTypeCode | None = None
            nullable = False
            if self.peek() == 58:  # ':'
                self.advance()
                if self.pos >= self.length:
                    self.fail("INVALID_TABLE_HEADER", "Unexpected EOF after ':' in table header")
                tc = chr(self.advance())
                if tc not in _VALID_TYPE_CODES:
                    self.fail("INVALID_TABLE_HEADER", f"Unknown type hint ':{tc}'")
                type_code = tc  # type: ignore[assignment]
                if self.peek() == 63:  # '?'
                    self.advance()
                    nullable = True

            cols.append(
                TautColumnDef(
                    name=name,
                    is_primary_key=is_pk,
                    type_code=type_code,
                    nullable=nullable,
                )
            )

            if self.peek() == 93:
                self.advance()
                break
            if not _is_hws(self.peek()):
                self.fail("INVALID_TABLE_HEADER", "Expected space or ']' in table header")
            self.skip_hws()
            if self.peek() == 93:
                self.advance()
                break

        self.consume_line_end()
        return cols

    def _read_inline_value(self) -> TautValue:
        ch = self.peek()
        if ch == -1:
            self.fail("UNEXPECTED_TOKEN", "Unexpected EOF while reading value")
        if ch == 34:  # '"'
            return self._read_quoted_string()
        if ch == 45 or _is_digit(ch):
            return self._read_number()
        if ch == 91:  # '['
            return self._read_inline_array()
        if ch == 123:  # '{'
            return self._read_inline_object()
        if ch == 36:  # '$'
            self.advance()
            alias_id = self._read_hash_id()
            if alias_id not in self.dict:
                self.fail("UNDEFINED_ALIAS", f"Undefined alias '${alias_id}'")
            return self.dict[alias_id]
        if ch == 38:  # '&'
            if self.core_only:
                self.fail(
                    "LAYER2_IN_CORE_MODE",
                    "External blob reference (&) is not allowed in strict Core mode",
                )
            return self._read_blob_ref()
        if _is_ident_start(ch):
            return self._read_bare_value()
        if ch == 43 or ch == 46:
            self.fail("INVALID_NUMBER", f"Invalid numeric literal starting with '{chr(ch)}'")
        self.fail("UNEXPECTED_TOKEN", f"Unexpected character '{chr(ch)}' at value start")

    def _read_inline_array(self) -> TautArray:
        if self.inline_depth >= _MAX_NESTING_DEPTH:
            self.fail("MAX_DEPTH_EXCEEDED", f"Maximum inline nesting depth ({_MAX_NESTING_DEPTH}) exceeded")
        self.inline_depth += 1
        try:
            self.advance()  # '['
            arr: TautArray = []
            self.skip_hws()
            if self.peek() == 93:
                self.advance()
                return arr
            while True:
                if self.pos >= self.length or _is_line_end(self.peek()):
                    self.fail("UNCLOSED_CONTAINER", "Unclosed inline array '['")
                arr.append(self._read_inline_value())
                nxt = self.peek()
                if nxt == 93:
                    self.advance()
                    return arr
                if nxt == 44:
                    self.fail("UNEXPECTED_TOKEN", "Commas are not allowed in inline arrays")
                if not _is_hws(nxt):
                    if self.pos >= self.length or _is_line_end(nxt):
                        self.fail("UNCLOSED_CONTAINER", "Unclosed inline array '['")
                    self.fail("UNEXPECTED_TOKEN", f"Expected space or ']' in inline array, got '{chr(nxt)}'")
                self.skip_hws()
                if self.peek() == 93:
                    self.advance()
                    return arr
        finally:
            self.inline_depth -= 1

    def _read_inline_object(self) -> TautObject:
        if self.inline_depth >= _MAX_NESTING_DEPTH:
            self.fail("MAX_DEPTH_EXCEEDED", f"Maximum inline nesting depth ({_MAX_NESTING_DEPTH}) exceeded")
        self.inline_depth += 1
        try:
            self.advance()  # '{'
            obj: TautObject = {}
            self.skip_hws()
            if self.peek() == 125:
                self.advance()
                return obj
            while True:
                if self.pos >= self.length or _is_line_end(self.peek()):
                    self.fail("UNCLOSED_CONTAINER", "Unclosed inline object '{'")
                key = self._read_key()
                if not _is_hws(self.peek()):
                    self.fail("UNEXPECTED_TOKEN", f"Expected space after inline object key '{key}'")
                self.skip_hws()
                val = self._read_inline_value()
                if key in obj:
                    self.fail("DUPLICATE_KEY", f"Duplicate key '{key}' in inline object")
                obj[key] = val

                nxt = self.peek()
                if nxt == 125:
                    self.advance()
                    return obj
                if nxt == 44:
                    self.fail("UNEXPECTED_TOKEN", "Commas are not allowed in inline objects")
                if not _is_hws(nxt):
                    if self.pos >= self.length or _is_line_end(nxt):
                        self.fail("UNCLOSED_CONTAINER", "Unclosed inline object '{'")
                    self.fail("UNEXPECTED_TOKEN", "Expected space or '}' in inline object")
                self.skip_hws()
                if self.peek() == 125:
                    self.advance()
                    return obj
        finally:
            self.inline_depth -= 1

    def _read_blob_ref(self) -> TautBlobRef:
        self.advance()  # '&'
        scheme = self._read_bare_key()
        if self.peek() != 58:
            self.fail("INVALID_BLOB_REF", "Expected ':' after blob scheme")
        self.advance()
        id_start = self.pos
        while self.pos < self.length and _is_blob_id_char(self.peek()):
            self.advance()
        blob_id = self.src[id_start : self.pos]
        if not blob_id:
            self.fail("INVALID_BLOB_REF", "Empty blob reference ID")

        params: dict[str, str] = {}
        while self.peek() == 59:  # ';'
            self.advance()
            p_key = self._read_bare_key()
            if self.peek() != 61:
                self.fail("INVALID_BLOB_REF", f"Expected '=' after blob param '{p_key}'")
            self.advance()
            v_start = self.pos
            while self.pos < self.length and _is_blob_id_char(self.peek()):
                self.advance()
            p_val = self.src[v_start : self.pos]
            if not p_val:
                self.fail("INVALID_BLOB_REF", f"Empty value for blob param '{p_key}'")
            params[p_key] = p_val

        return {"kind": "blob_ref", "scheme": scheme, "id": blob_id, "params": params}

    def _read_key(self) -> str:
        if self.peek() == 34:
            return self._read_quoted_string()
        return self._read_bare_key()

    def _read_bare_key(self) -> str:
        start = self.pos
        if self.pos >= self.length or not _is_ident_start(self.peek()):
            self.fail("UNEXPECTED_TOKEN", "Expected identifier key")
        self.advance()
        while self.pos < self.length and _is_key_cont(self.peek()):
            self.advance()
        return self.src[start : self.pos]

    def _read_hash_id(self) -> str:
        start = self.pos
        while self.pos < self.length and _is_base36_lower(self.peek()):
            self.advance()
        alias_id = self.src[start : self.pos]
        nxt = self.peek()
        if len(alias_id) < 2 or (
            nxt != -1 and not _is_hws(nxt) and not _is_line_end(nxt) and nxt != 93 and nxt != 125
        ):
            self.fail("INVALID_HASH_ID", f"Invalid lowercase Base36 hash_id '{alias_id}'")
        return alias_id

    def _read_bare_value(self) -> TautValue:
        start = self.pos
        self.advance()
        while self.pos < self.length and _is_val_cont(self.peek()):
            self.advance()
        word = self.src[start : self.pos]
        if word == "true":
            return True
        if word == "false":
            return False
        if word == "null":
            return None
        return word

    def _read_number(self) -> int | float:
        start = self.pos
        if self.peek() == 45:
            self.advance()
        first = self.peek()
        if first == 48:
            self.advance()
            if _is_digit(self.peek()):
                self.fail("INVALID_NUMBER", "Leading zeros are not allowed in numbers")
        elif 49 <= first <= 57:
            self.advance()
            while _is_digit(self.peek()):
                self.advance()
        else:
            self.fail("INVALID_NUMBER", "Expected digit in number")

        is_float = False
        if self.peek() == 46:
            is_float = True
            self.advance()
            if not _is_digit(self.peek()):
                self.fail("INVALID_NUMBER", "Expected digit after decimal point")
            while _is_digit(self.peek()):
                self.advance()

        if self.peek() in (101, 69):
            is_float = True
            self.advance()
            if self.peek() in (43, 45):
                self.advance()
            if not _is_digit(self.peek()):
                self.fail("INVALID_NUMBER", "Expected digit in exponent")
            while _is_digit(self.peek()):
                self.advance()

        raw = self.src[start : self.pos]
        if is_float:
            num = float(raw)
            if not math.isfinite(num):
                self.fail("INVALID_NUMBER", f"Number out of finite range: {raw}")
            if num == 0.0:
                return 0
            return num
        val = int(raw)
        if not math.isfinite(float(val)):
            self.fail("INVALID_NUMBER", f"Number out of finite range: {raw}")
        return 0 if val == 0 else val

    def _read_quoted_string(self) -> str:
        self.advance()  # opening '"'
        parts: list[str] = []
        chunk_start = self.pos

        while self.pos < self.length:
            ch = ord(self.src[self.pos])
            if ch == 34:  # '"'
                parts.append(self.src[chunk_start : self.pos])
                self.advance()
                return "".join(parts)
            if ch == 92:  # '\\'
                parts.append(self.src[chunk_start : self.pos])
                self.advance()
                if self.pos >= self.length:
                    self.fail("UNTERMINATED_STRING", "Unterminated escape in string")
                esc = self.advance()
                if esc == 34:
                    parts.append('"')
                elif esc == 92:
                    parts.append("\\")
                elif esc == 47:
                    parts.append("/")
                elif esc == 98:
                    parts.append("\b")
                elif esc == 102:
                    parts.append("\f")
                elif esc == 110:
                    parts.append("\n")
                elif esc == 114:
                    parts.append("\r")
                elif esc == 116:
                    parts.append("\t")
                elif esc == 117:
                    code = self._read_hex4()
                    if 0xD800 <= code <= 0xDBFF:
                        # Check for trailing UTF-16 low surrogate \uXXXX
                        if (
                            self.pos + 6 <= self.length
                            and self.src[self.pos] == "\\"
                            and self.src[self.pos + 1] == "u"
                        ):
                            saved_pos, saved_line, saved_col = self.pos, self.line, self.col
                            self.advance()
                            self.advance()
                            low = self._read_hex4()
                            if 0xDC00 <= low <= 0xDFFF:
                                cp = 0x10000 + ((code - 0xD800) << 10) + (low - 0xDC00)
                                parts.append(chr(cp))
                            else:
                                self.pos, self.line, self.col = saved_pos, saved_line, saved_col
                                parts.append(chr(code))
                        else:
                            parts.append(chr(code))
                    else:
                        parts.append(chr(code))
                else:
                    self.fail("INVALID_ESCAPE", f"Invalid escape sequence \\{chr(esc)}")
                chunk_start = self.pos
                continue
            if ch < 0x20:
                self.fail("UNESCAPED_CONTROL_CHAR", f"Unescaped control character U+{ch:04x}")
            self.advance()

        self.fail("UNTERMINATED_STRING", "Unterminated quoted string")

    def _read_hex4(self) -> int:
        if self.pos + 4 > self.length:
            self.fail("INVALID_ESCAPE", "Incomplete \\uXXXX escape")
        hex_str = self.src[self.pos : self.pos + 4]
        if not _HEX4_RE.match(hex_str):
            self.fail("INVALID_ESCAPE", f"Invalid hex escape \\u{hex_str}")
        for _ in range(4):
            self.advance()
        return int(hex_str, 16)


def internal_parse(text: str, core_only: bool, recover_mode: bool) -> InternalParseOutput:
    return _Scanner(text, core_only, recover_mode).run()


def parse_core(text: str) -> JsonValue:
    """Strict Layer 1 Core parser returning pure JSON-compatible Python values."""
    res = internal_parse(text, core_only=True, recover_mode=False)
    if res.error is not None:
        raise res.error
    return res.value  # type: ignore[return-value]


def parse(text: str, *, core_only: bool = False) -> ParseResult:
    """Full Layer 2 parser returning `ParseResult(data, meta, truncated, warnings)`."""
    res = internal_parse(text, core_only=core_only, recover_mode=False)
    if res.error is not None:
        raise res.error
    return ParseResult(
        data=res.value,
        meta=res.meta,
        truncated=res.truncated,
        warnings=res.warnings,
    )


def parse_with_recovery(text: str, *, core_only: bool = False) -> RecoveryResult:
    """Heuristic-free deterministic recovery parser for truncated streams."""
    res = internal_parse(text, core_only=core_only, recover_mode=True)
    return RecoveryResult(
        value=res.value,
        meta=res.meta,
        truncated=res.truncated,
        truncated_at=res.truncated_at,
        active_section=res.active_section,
        error=res.error,
    )
