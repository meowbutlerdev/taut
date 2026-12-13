from __future__ import annotations

import json
import math
import re
from typing import Any

from .hash import build_intern_dictionary, utf8_byte_length
from .parser import parse_core
from .types import JsonArray, JsonObject, JsonValue, TautMeta

_BARE_KEY_RE = re.compile(r"^[A-Za-z_][A-Za-z0-9_-]*$")
_BARE_VALUE_RE = re.compile(r"^[A-Za-z_][A-Za-z0-9_.\-/:]*$")
_RESERVED_WORDS: frozenset[str] = frozenset({"true", "false", "null"})
_MIN_INLINE_OBJECT_PATH_LEN = 16


def _is_plain_object(v: Any) -> bool:
    return isinstance(v, dict)


def _is_primitive(v: Any) -> bool:
    return v is None or isinstance(v, (bool, int, float, str))


def _can_use_multiline(s: str) -> bool:
    if "\n" not in s:
        return False
    for ch in s:
        code = ord(ch)
        if code == 13:
            return False
        if code < 0x20 and code not in (10, 9):
            return False
    return True


def _quote_string(s: str) -> str:
    return json.dumps(s, ensure_ascii=False)


def _format_key(key: str) -> str:
    if _BARE_KEY_RE.match(key) and key not in _RESERVED_WORDS:
        return key
    return _quote_string(key)


def _format_number(n: int | float) -> str:
    if isinstance(n, bool):
        return "true" if n else "false"
    if isinstance(n, int):
        return "0" if n == 0 else str(n)
    if not math.isfinite(n):
        raise ValueError(f"TAUT cannot serialize non-finite number: {n}")
    if n == 0.0:
        return "0"
    if n.is_integer() and abs(n) < 1e21:
        return str(int(n))
    return str(n)


def _format_scalar_value(v: JsonValue, dictionary: dict[str, str]) -> str:
    if v is None:
        return "null"
    if isinstance(v, bool):
        return "true" if v else "false"
    if isinstance(v, (int, float)):
        return _format_number(v)
    if isinstance(v, str):
        alias = dictionary.get(v)
        if alias is not None:
            return f"${alias}"
        if _BARE_VALUE_RE.match(v) and v not in _RESERVED_WORDS:
            return v
        return _quote_string(v)
    if isinstance(v, list):
        if not v:
            return "[]"
        return "[" + " ".join(_format_scalar_value(el, dictionary) for el in v) + "]"
    if isinstance(v, dict):
        keys = sorted(v.keys())
        if not keys:
            return "{}"
        return "{" + " ".join(f"{_format_key(k)} {_format_scalar_value(v[k], dictionary)}" for k in keys) + "}"
    raise TypeError(f"TAUT cannot serialize value of type {type(v).__name__}")


def _format_multiline(s: str) -> str:
    lines = s.split("\n")
    return "|\n" + "\n".join(f"|{line}" for line in lines) + "\n"


def _is_compact_inline_value(v: JsonValue) -> bool:
    if v is None or isinstance(v, (bool, int, float)):
        return True
    if isinstance(v, str):
        return not _can_use_multiline(v)
    if isinstance(v, list):
        return all(_is_primitive(el) and (not isinstance(el, str) or not _can_use_multiline(el)) for el in v)
    if isinstance(v, dict):
        if len(v) > 4:
            return False
        return all(
            _is_primitive(child) and (not isinstance(child, str) or not _can_use_multiline(child))
            for child in v.values()
        )
    return False


def _is_object_array(arr: JsonArray) -> bool:
    return len(arr) > 0 and all(_is_plain_object(el) for el in arr)


def _is_table_eligible(arr: JsonArray) -> bool:
    if len(arr) < 2:
        return False
    col_set: set[str] = set()
    for el in arr:
        if not isinstance(el, dict) or len(el) == 0:
            return False
        for k, val in el.items():
            col_set.add(k)
            if not _is_compact_inline_value(val):
                return False
    return len(col_set) > 0


def _collect_string_frequencies(v: JsonValue, counts: dict[str, int]) -> None:
    if isinstance(v, str):
        if not _can_use_multiline(v):
            counts[v] = counts.get(v, 0) + 1
        return
    if isinstance(v, float) and not math.isfinite(v):
        raise ValueError(f"TAUT cannot serialize non-finite number: {v}")
    if isinstance(v, list):
        for el in v:
            _collect_string_frequencies(el, counts)
        return
    if isinstance(v, dict):
        for val in v.values():
            _collect_string_frequencies(val, counts)


def _select_interned_strings(v: JsonValue) -> tuple[dict[str, str], list[tuple[str, str]]]:
    counts: dict[str, int] = {}
    _collect_string_frequencies(v, counts)

    candidates: list[str] = []
    for s, freq in counts.items():
        if freq < 2:
            continue
        byte_len = utf8_byte_length(s)
        if (byte_len - 14) * freq > byte_len + 18:
            candidates.append(s)

    return build_intern_dictionary(candidates)


def _emit_envelope(meta: TautMeta, out: list[str]) -> None:
    if "v" in meta and meta["v"] is not None:
        out.append(f"%v {_format_number(meta['v'])}\n")
    if "mode" in meta and meta["mode"] is not None:
        out.append(f"%mode {meta['mode']}\n")
    if "count" in meta and isinstance(meta["count"], dict):
        for k in sorted(meta["count"].keys()):
            out.append(f"%count {k}={_format_number(meta['count'][k])}\n")
    if "schema" in meta and isinstance(meta["schema"], str):
        out.append(f"%schema {_quote_string(meta['schema'])}\n")
    if "src" in meta and isinstance(meta["src"], str):
        out.append(f"%src {_quote_string(meta['src'])}\n")


def _emit_table(
    header_prefix: str,
    rows: list[JsonObject],
    dictionary: dict[str, str],
    out: list[str],
) -> None:
    col_set: set[str] = set()
    for r in rows:
        col_set.update(r.keys())
    cols = sorted(col_set)
    out.append(f"{header_prefix}[{' '.join(_format_key(c) for c in cols)}]\n")

    for r in rows:
        cells = ["~" if col not in r else _format_scalar_value(r[col], dictionary) for col in cols]
        out.append(" ".join(cells) + "\n")


def _should_inline_compact_object(val: JsonObject, child_path: str) -> bool:
    return (
        len(child_path) >= _MIN_INLINE_OBJECT_PATH_LEN
        and len(val) > 0
        and _is_compact_inline_value(val)
    )


def _select_hybrid_table_columns(arr: list[JsonObject], path_len: int) -> list[str] | None:
    if len(arr) < 2:
        return None
    all_keys: set[str] = set()
    freq: dict[str, int] = {}
    all_compact: dict[str, bool] = {}

    for el in arr:
        for k, val in el.items():
            all_keys.add(k)
            freq[k] = freq.get(k, 0) + 1
            if all_compact.get(k) is not False:
                all_compact[k] = _is_compact_inline_value(val)

    min_freq = math.ceil(len(arr) * 0.5)
    hoisted = [k for k in all_keys if all_compact.get(k) is True and freq.get(k, 0) >= min_freq]
    if len(hoisted) < 3:
        return None

    col_set = set(hoisted)
    saved_chars = 0
    absent_count = 0
    resume_count = 0

    for i, el in enumerate(arr):
        for k in hoisted:
            if k in el:
                if i > 0:
                    saved_chars += len(_format_key(k)) + 1
            else:
                absent_count += 1
        if any(k not in col_set for k in el) and i < len(arr) - 1:
            resume_count += 1

    overhead_chars = resume_count * (path_len + 5) + absent_count * 2
    if saved_chars <= overhead_chars + 16:
        return None

    return sorted(hoisted)


def _emit_hybrid_table(
    header_prefix: str,
    cursor_path: str,
    rows: list[JsonObject],
    cols: list[str],
    dictionary: dict[str, str],
    out: list[str],
) -> None:
    col_set = set(cols)
    out.append(f"{header_prefix}[{' '.join(_format_key(c) for c in cols)}]\n")
    in_table_mode = True

    for row in rows:
        if not in_table_mode:
            out.append(f"{header_prefix}[+]\n")
            in_table_mode = True

        cells = ["~" if col not in row else _format_scalar_value(row[col], dictionary) for col in cols]
        out.append(" ".join(cells) + "\n")

        tail_keys = sorted(k for k in row if k not in col_set)
        if not tail_keys:
            continue

        extra_direct_keys: list[str] = []
        section_keys: list[str] = []

        for k in tail_keys:
            val = row[k]
            child_path = f"{cursor_path}.{_format_key(k)}"
            if isinstance(val, dict) and len(val) > 0 and not _should_inline_compact_object(val, child_path):
                section_keys.append(k)
            elif isinstance(val, list) and _is_object_array(val):
                section_keys.append(k)
            else:
                extra_direct_keys.append(k)

        if extra_direct_keys:
            out.append(f"{header_prefix}[.]\n")
            for k in extra_direct_keys:
                val = row[k]
                if isinstance(val, str) and _can_use_multiline(val):
                    out.append(f"{_format_key(k)} {_format_multiline(val)}")
                else:
                    out.append(f"{_format_key(k)} {_format_scalar_value(val, dictionary)}\n")
            in_table_mode = False

        if section_keys:
            for k in section_keys:
                val = row[k]
                child_path = f"{cursor_path}.{_format_key(k)}"
                if isinstance(val, dict):
                    _emit_object_body(val, child_path, dictionary, out)
                elif isinstance(val, list) and _is_table_eligible(val):
                    _emit_table(f"@{child_path}", val, dictionary, out)  # type: ignore[arg-type]
                elif isinstance(val, list) and _is_object_array(val):
                    sub_cols = _select_hybrid_table_columns(val, len(child_path))  # type: ignore[arg-type]
                    if sub_cols is not None:
                        _emit_hybrid_table(
                            f"@{child_path}",
                            f"{child_path}[]",
                            val,  # type: ignore[arg-type]
                            sub_cols,
                            dictionary,
                            out,
                        )
                    else:
                        for sub_elem in val:
                            out.append(f"@{child_path}[]\n")
                            _emit_cursor_element(sub_elem, f"{child_path}[]", dictionary, out)  # type: ignore[arg-type]
            in_table_mode = False


def _emit_object_body(
    obj: JsonObject,
    path_prefix: str,
    dictionary: dict[str, str],
    out: list[str],
) -> None:
    keys = sorted(obj.keys())
    direct_keys: list[str] = []
    section_keys: list[str] = []
    inlinable_compact_keys: list[str] = []

    for k in keys:
        val = obj[k]
        seg = _format_key(k)
        child_path = f"{path_prefix}.{seg}" if path_prefix else seg
        if isinstance(val, dict) and len(val) > 0:
            if _should_inline_compact_object(val, child_path):
                inlinable_compact_keys.append(k)
            else:
                section_keys.append(k)
        elif isinstance(val, list) and _is_object_array(val):
            section_keys.append(k)
        else:
            direct_keys.append(k)

    can_inline_children = (not path_prefix) or len(direct_keys) > 0 or len(inlinable_compact_keys) >= 2
    if can_inline_children:
        if inlinable_compact_keys:
            direct_keys.extend(inlinable_compact_keys)
            direct_keys.sort()
    else:
        if inlinable_compact_keys:
            section_keys.extend(inlinable_compact_keys)
            section_keys.sort()

    if path_prefix and direct_keys:
        out.append(f"@{path_prefix}\n")

    for k in direct_keys:
        val = obj[k]
        if isinstance(val, str) and _can_use_multiline(val):
            out.append(f"{_format_key(k)} {_format_multiline(val)}")
        else:
            out.append(f"{_format_key(k)} {_format_scalar_value(val, dictionary)}\n")

    for k in section_keys:
        val = obj[k]
        seg = _format_key(k)
        child_path = f"{path_prefix}.{seg}" if path_prefix else seg
        if isinstance(val, dict):
            _emit_object_body(val, child_path, dictionary, out)
        elif isinstance(val, list) and _is_table_eligible(val):
            _emit_table(f"@{child_path}", val, dictionary, out)  # type: ignore[arg-type]
        elif isinstance(val, list) and _is_object_array(val):
            hybrid_cols = _select_hybrid_table_columns(val, len(child_path))  # type: ignore[arg-type]
            if hybrid_cols is not None:
                _emit_hybrid_table(
                    f"@{child_path}",
                    f"{child_path}[]",
                    val,  # type: ignore[arg-type]
                    hybrid_cols,
                    dictionary,
                    out,
                )
            else:
                for elem in val:
                    out.append(f"@{child_path}[]\n")
                    _emit_cursor_element(elem, f"{child_path}[]", dictionary, out)  # type: ignore[arg-type]


def _emit_cursor_element(
    elem: JsonObject,
    cursor_path: str,
    dictionary: dict[str, str],
    out: list[str],
) -> None:
    keys = sorted(elem.keys())
    direct_keys: list[str] = []
    section_keys: list[str] = []

    for k in keys:
        val = elem[k]
        child_path = f"{cursor_path}.{_format_key(k)}"
        if isinstance(val, dict) and len(val) > 0 and not _should_inline_compact_object(val, child_path):
            section_keys.append(k)
        elif isinstance(val, list) and _is_object_array(val):
            section_keys.append(k)
        else:
            direct_keys.append(k)

    for k in direct_keys:
        val = elem[k]
        if isinstance(val, str) and _can_use_multiline(val):
            out.append(f"{_format_key(k)} {_format_multiline(val)}")
        else:
            out.append(f"{_format_key(k)} {_format_scalar_value(val, dictionary)}\n")

    for k in section_keys:
        val = elem[k]
        child_path = f"{cursor_path}.{_format_key(k)}"
        if isinstance(val, dict):
            _emit_object_body(val, child_path, dictionary, out)
        elif isinstance(val, list) and _is_table_eligible(val):
            _emit_table(f"@{child_path}", val, dictionary, out)  # type: ignore[arg-type]
        elif isinstance(val, list) and _is_object_array(val):
            hybrid_cols = _select_hybrid_table_columns(val, len(child_path))  # type: ignore[arg-type]
            if hybrid_cols is not None:
                _emit_hybrid_table(
                    f"@{child_path}",
                    f"{child_path}[]",
                    val,  # type: ignore[arg-type]
                    hybrid_cols,
                    dictionary,
                    out,
                )
            else:
                for sub_elem in val:
                    out.append(f"@{child_path}[]\n")
                    _emit_cursor_element(sub_elem, f"{child_path}[]", dictionary, out)  # type: ignore[arg-type]


def stringify(
    value: JsonValue,
    *,
    intern: bool = True,
    meta: TautMeta | None = None,
) -> str:
    """Serialize any JSON-compatible Python value into deterministic TAUT Canonical Form."""
    if intern:
        string_to_id, entries = _select_interned_strings(value)
    else:
        string_to_id, entries = {}, []

    out: list[str] = []

    if meta is not None:
        _emit_envelope(meta, out)

    for alias_id, str_val in entries:
        out.append(f"${alias_id} {_quote_string(str_val)}\n")

    if isinstance(value, dict):
        if not value:
            out.append("@= {}\n")
        else:
            _emit_object_body(value, "", string_to_id, out)
    elif isinstance(value, list):
        if not value:
            out.append("@= []\n")
        elif _is_table_eligible(value):
            _emit_table("@", value, string_to_id, out)  # type: ignore[arg-type]
        elif _is_object_array(value):
            hybrid_cols = _select_hybrid_table_columns(value, 0)  # type: ignore[arg-type]
            if hybrid_cols is not None:
                _emit_hybrid_table("@", "[]", value, hybrid_cols, string_to_id, out)  # type: ignore[arg-type]
            else:
                for elem in value:
                    out.append("@[]\n")
                    _emit_cursor_element(elem, "[]", string_to_id, out)  # type: ignore[arg-type]
        else:
            out.append(f"@= {_format_scalar_value(value, string_to_id)}\n")
    elif isinstance(value, str) and _can_use_multiline(value):
        out.append(f"@= {_format_multiline(value)}")
    else:
        out.append(f"@= {_format_scalar_value(value, string_to_id)}\n")

    out.append("@.\n")
    return "".join(out)


def format_taut(text: str, *, intern: bool = True) -> str:
    """Canonicalize any valid TAUT Layer 1 Core document."""
    return stringify(parse_core(text), intern=intern)
