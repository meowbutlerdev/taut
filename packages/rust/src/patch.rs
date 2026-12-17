use std::collections::BTreeMap;

use crate::error::{TautError, TautErrorCode};
use crate::parser::{internal_parse, PatchOp, PathSegment, TableCell};
use crate::value::{TautArray, TautObject, TautValue};

fn resolve_object_path<'a>(
    root: &'a mut TautObject,
    path: &[PathSegment],
    create_missing: bool,
) -> Result<Option<&'a mut TautObject>, TautError> {
    let mut cur = root;
    for seg in path {
        if seg.cursor {
            let Some(val) = cur.get_mut(&seg.key) else {
                return Ok(None);
            };
            let Some(arr) = val.as_array_mut() else {
                return Ok(None);
            };
            let Some(last) = arr.last_mut() else {
                return Ok(None);
            };
            let Some(obj) = last.as_object_mut() else {
                return Ok(None);
            };
            cur = obj;
        } else {
            if !cur.contains_key(&seg.key) {
                if !create_missing {
                    return Ok(None);
                }
                cur.insert(seg.key.clone(), TautValue::Object(BTreeMap::new()));
            }
            let val = cur.get_mut(&seg.key).unwrap();
            let Some(obj) = val.as_object_mut() else {
                return Err(TautError::new(
                    TautErrorCode::PathConflict,
                    format!("Patch path segment '{}' conflicts with non-object value", seg.key),
                    0,
                    1,
                    1,
                ));
            };
            cur = obj;
        }
    }
    Ok(Some(cur))
}

fn resolve_table_array<'a>(
    root: &'a mut TautObject,
    path: &[PathSegment],
    create_missing: bool,
) -> Result<Option<&'a mut TautArray>, TautError> {
    let Some((last, parent_path)) = path.split_last() else {
        return Ok(None);
    };
    let Some(parent) = resolve_object_path(root, parent_path, create_missing)? else {
        return Ok(None);
    };
    if !parent.contains_key(&last.key) {
        if !create_missing {
            return Ok(None);
        }
        parent.insert(last.key.clone(), TautValue::Array(Vec::new()));
    }
    match parent.get_mut(&last.key).unwrap() {
        TautValue::Array(arr) => Ok(Some(arr)),
        _ => Err(TautError::new(
            TautErrorCode::InvalidPatchTarget,
            format!("Patch table target '{}' is not an array", last.key),
            0,
            1,
            1,
        )),
    }
}

fn row_matches_pk(row: &TautValue, pk_columns: &[String], pk_values: &[TautValue]) -> bool {
    let Some(map) = row.as_object() else {
        return false;
    };
    for (col, val) in pk_columns.iter().zip(pk_values.iter()) {
        match map.get(col) {
            Some(existing) if existing == val => {}
            _ => return false,
        }
    }
    true
}

fn apply_single_op(root: &mut TautObject, op: PatchOp) -> Result<(), TautError> {
    match op {
        PatchOp::SetKv { path, key, value } => {
            if let Some(target) = resolve_object_path(root, &path, true)? {
                target.insert(key, value);
            }
        }
        PatchOp::DelKey { path, key } => {
            if let Some(target) = resolve_object_path(root, &path, false)? {
                target.remove(&key);
            }
        }
        PatchOp::DelSection { path } => {
            if let Some((last, parent_path)) = path.split_last() {
                if let Some(parent) = resolve_object_path(root, parent_path, false)? {
                    parent.remove(&last.key);
                }
            }
        }
        PatchOp::UpsertRow {
            path,
            columns,
            cells,
        } => {
            let Some(table) = resolve_table_array(root, &path, true)? else {
                return Err(TautError::new(
                    TautErrorCode::InvalidPatchTarget,
                    "Table patch requires a path target",
                    0,
                    1,
                    1,
                ));
            };
            let mut pk_columns = Vec::new();
            let mut pk_values = Vec::new();
            for (col, cell) in columns.iter().zip(cells.iter()) {
                if col.is_primary_key {
                    match cell {
                        TableCell::Absent => {
                            return Err(TautError::new(
                                TautErrorCode::InvalidPatchTarget,
                                format!("Primary key '{}' cannot be absent (~)", col.name),
                                0,
                                1,
                                1,
                            ));
                        }
                        TableCell::Value(v) => {
                            pk_columns.push(col.name.clone());
                            pk_values.push(v.clone());
                        }
                    }
                }
            }
            if pk_columns.is_empty() {
                return Err(TautError::new(
                    TautErrorCode::InvalidPatchTarget,
                    "Patch table upsert requires at least one primary key (!) column",
                    0,
                    1,
                    1,
                ));
            }

            if let Some(idx) = table
                .iter()
                .position(|r| row_matches_pk(r, &pk_columns, &pk_values))
            {
                if let Some(existing_row) = table[idx].as_object_mut() {
                    for (col, cell) in columns.iter().zip(cells.into_iter()) {
                        match cell {
                            TableCell::Absent => {
                                existing_row.remove(&col.name);
                            }
                            TableCell::Value(v) => {
                                existing_row.insert(col.name.clone(), v);
                            }
                        }
                    }
                }
            } else {
                let mut new_row = BTreeMap::new();
                for (col, cell) in columns.iter().zip(cells.into_iter()) {
                    if let TableCell::Value(v) = cell {
                        new_row.insert(col.name.clone(), v);
                    }
                }
                table.push(TautValue::Object(new_row));
            }
        }
        PatchOp::DelRow {
            path,
            pk_columns,
            pk_values,
        } => {
            if let Some(table) = resolve_table_array(root, &path, false)? {
                if let Some(idx) = table
                    .iter()
                    .position(|r| row_matches_pk(r, &pk_columns, &pk_values))
                {
                    table.remove(idx);
                }
            }
        }
    }
    Ok(())
}

/// Applies a Layer 2 `%mode patch` TAUT document non-destructively onto `base`,
/// returning a newly cloned patched value.
pub fn apply_patch(base: &TautValue, patch_input: &str) -> Result<TautValue, TautError> {
    let parsed = internal_parse(patch_input, false, false);
    if let Some(err) = parsed.error {
        return Err(err);
    }
    if parsed.meta.mode.as_deref() != Some("patch") {
        return Err(TautError::new(
            TautErrorCode::PatchOpInFullMode,
            "apply_patch() requires '%mode patch' in the patch document envelope",
            0,
            1,
            1,
        ));
    }

    let mut cloned = base.clone();
    let Some(root_obj) = cloned.as_object_mut() else {
        return Err(TautError::new(
            TautErrorCode::InvalidPatchTarget,
            "apply_patch() base value must be an object",
            0,
            1,
            1,
        ));
    };

    for op in parsed.patch_ops {
        apply_single_op(root_obj, op)?;
    }

    Ok(cloned)
}
