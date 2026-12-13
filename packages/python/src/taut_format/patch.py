from __future__ import annotations

from typing import Any

from .errors import TautError
from .parser import (
    ABSENT,
    DelKeyOp,
    DelRowOp,
    DelSectionOp,
    PatchOp,
    PathSegment,
    SetKvOp,
    UpsertRowOp,
    internal_parse,
    is_blob_ref,
)
from .types import TautArray, TautObject, TautValue


def _deep_clone(value: Any) -> Any:
    if value is None or isinstance(value, (bool, int, float, str)):
        return value
    if isinstance(value, list):
        return [_deep_clone(item) for item in value]
    if is_blob_ref(value):
        return {
            "kind": "blob_ref",
            "scheme": value["scheme"],
            "id": value["id"],
            "params": dict(value["params"]),
        }
    if isinstance(value, dict):
        return {k: _deep_clone(v) for k, v in value.items()}
    return value


def _strict_scalar_eq(a: Any, b: Any) -> bool:
    if isinstance(a, bool) or isinstance(b, bool):
        return type(a) is type(b) and a == b
    return a == b


def _resolve_object_path(
    root: TautObject,
    path: tuple[PathSegment, ...],
    create_missing: bool,
) -> TautObject | None:
    cur = root
    for seg in path:
        if seg.cursor:
            if seg.key not in cur:
                return None
            arr = cur[seg.key]
            if not isinstance(arr, list) or not arr:
                return None
            last = arr[-1]
            if not isinstance(last, dict) or is_blob_ref(last):
                return None
            cur = last
        else:
            if seg.key not in cur:
                if not create_missing:
                    return None
                nxt: TautObject = {}
                cur[seg.key] = nxt
                cur = nxt
            else:
                existing = cur[seg.key]
                if not isinstance(existing, dict) or is_blob_ref(existing):
                    raise TautError(
                        "PATH_CONFLICT",
                        f"Patch path segment '{seg.key}' conflicts with non-object value",
                        0,
                        1,
                        1,
                    )
                cur = existing
    return cur


def _resolve_table_array(
    root: TautObject,
    path: tuple[PathSegment, ...],
    create_missing: bool,
) -> TautArray | None:
    if not path:
        return None
    parent = _resolve_object_path(root, path[:-1], create_missing)
    if parent is None:
        return None
    last = path[-1]
    if last.key not in parent:
        if not create_missing:
            return None
        arr: TautArray = []
        parent[last.key] = arr
        return arr
    existing = parent[last.key]
    if not isinstance(existing, list):
        raise TautError(
            "INVALID_PATCH_TARGET",
            f"Patch table target '{last.key}' is not an array",
            0,
            1,
            1,
        )
    return existing


def _row_matches_pk(
    row: Any,
    pk_columns: tuple[str, ...],
    pk_values: tuple[TautValue, ...],
) -> bool:
    if not isinstance(row, dict) or is_blob_ref(row):
        return False
    for col, val in zip(pk_columns, pk_values):
        if col not in row or not _strict_scalar_eq(row[col], val):
            return False
    return True


def _apply_single_op(root: TautObject, op: PatchOp) -> None:
    if isinstance(op, SetKvOp):
        target = _resolve_object_path(root, op.path, True)
        assert target is not None
        target[op.key] = _deep_clone(op.value)
        return

    if isinstance(op, DelKeyOp):
        target = _resolve_object_path(root, op.path, False)
        if target is not None and op.key in target:
            del target[op.key]
        return

    if isinstance(op, DelSectionOp):
        if not op.path:
            return
        parent = _resolve_object_path(root, op.path[:-1], False)
        last = op.path[-1]
        if parent is not None and last.key in parent:
            del parent[last.key]
        return

    if isinstance(op, UpsertRowOp):
        table = _resolve_table_array(root, op.path, True)
        if table is None:
            raise TautError("INVALID_PATCH_TARGET", "Table patch requires a path target", 0, 1, 1)

        pk_columns: list[str] = []
        pk_values: list[TautValue] = []
        for col, cell in zip(op.columns, op.cells):
            if col.is_primary_key:
                if cell is ABSENT:
                    raise TautError(
                        "INVALID_PATCH_TARGET",
                        f"Primary key '{col.name}' cannot be absent (~)",
                        0,
                        1,
                        1,
                    )
                pk_columns.append(col.name)
                pk_values.append(cell)  # type: ignore[arg-type]

        if not pk_columns:
            raise TautError(
                "INVALID_PATCH_TARGET",
                "Patch table upsert requires at least one primary key (!) column",
                0,
                1,
                1,
            )

        pk_cols_t = tuple(pk_columns)
        pk_vals_t = tuple(pk_values)
        match_idx = next(
            (i for i, r in enumerate(table) if _row_matches_pk(r, pk_cols_t, pk_vals_t)),
            -1,
        )
        if match_idx != -1:
            existing_row = table[match_idx]
            assert isinstance(existing_row, dict)
            for col, cell in zip(op.columns, op.cells):
                if cell is ABSENT:
                    existing_row.pop(col.name, None)
                else:
                    existing_row[col.name] = _deep_clone(cell)
        else:
            new_row: TautObject = {}
            for col, cell in zip(op.columns, op.cells):
                if cell is not ABSENT:
                    new_row[col.name] = _deep_clone(cell)
            table.append(new_row)
        return

    if isinstance(op, DelRowOp):
        table = _resolve_table_array(root, op.path, False)
        if table is None:
            return
        idx = next(
            (i for i, r in enumerate(table) if _row_matches_pk(r, op.pk_columns, op.pk_values)),
            -1,
        )
        if idx != -1:
            table.pop(idx)


def apply_patch(base: TautValue, patch_input: str) -> TautValue:
    """Apply a Layer 2 `%mode patch` TAUT document non-destructively onto `base`."""
    parsed = internal_parse(patch_input, core_only=False, recover_mode=False)
    if parsed.error is not None:
        raise parsed.error
    if parsed.meta.get("mode") != "patch":
        raise TautError(
            "PATCH_OP_IN_FULL_MODE",
            "apply_patch() requires '%mode patch' in the patch document envelope",
            0,
            1,
            1,
        )

    cloned = _deep_clone(base)
    if not isinstance(cloned, dict) or is_blob_ref(cloned):
        raise TautError(
            "INVALID_PATCH_TARGET",
            "apply_patch() base value must be a dict object",
            0,
            1,
            1,
        )

    for op in parsed.patch_ops:
        _apply_single_op(cloned, op)

    return cloned
