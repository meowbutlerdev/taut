import { TautError } from "./errors.js";
import {
  ABSENT,
  hasOwn,
  internalParse,
  isBlobRef,
  setOwn,
  type PatchOp,
  type PathSegment,
} from "./parser.js";
import type { TautArray, TautObject, TautValue } from "./types.js";

function deepClone(value: TautValue): TautValue {
  if (value === null || typeof value !== "object") {
    return value;
  }
  if (Array.isArray(value)) {
    return value.map((item) => deepClone(item));
  }
  if (isBlobRef(value)) {
    return {
      kind: "blob_ref",
      scheme: value.scheme,
      id: value.id,
      params: { ...value.params },
    };
  }
  const clone: TautObject = {};
  for (const key of Object.keys(value)) {
    setOwn(clone, key, deepClone(value[key]!));
  }
  return clone;
}

function resolveObjectPath(
  root: TautObject,
  path: readonly PathSegment[],
  createMissing: boolean,
): TautObject | null {
  let cur: TautObject = root;
  for (const seg of path) {
    if (seg.cursor) {
      if (!hasOwn(cur, seg.key)) return null;
      const arr = cur[seg.key];
      if (!Array.isArray(arr) || arr.length === 0) return null;
      const last = arr[arr.length - 1];
      if (typeof last !== "object" || last === null || Array.isArray(last) || isBlobRef(last)) {
        return null;
      }
      cur = last as TautObject;
    } else {
      if (!hasOwn(cur, seg.key)) {
        if (!createMissing) return null;
        const next: TautObject = {};
        setOwn(cur, seg.key, next);
        cur = next;
      } else {
        const existing = cur[seg.key];
        if (typeof existing !== "object" || existing === null || Array.isArray(existing) || isBlobRef(existing)) {
          throw new TautError(
            "PATH_CONFLICT",
            `Patch path segment '${seg.key}' conflicts with non-object value`,
            0,
            1,
            1,
          );
        }
        cur = existing as TautObject;
      }
    }
  }
  return cur;
}

function resolveTableArray(
  root: TautObject,
  path: readonly PathSegment[],
  createMissing: boolean,
): TautArray | null {
  if (path.length === 0) {
    return null;
  }
  const parent = resolveObjectPath(root, path.slice(0, -1), createMissing);
  if (parent === null) return null;
  const last = path[path.length - 1]!;
  if (!hasOwn(parent, last.key)) {
    if (!createMissing) return null;
    const arr: TautArray = [];
    setOwn(parent, last.key, arr);
    return arr;
  }
  const existing = parent[last.key];
  if (!Array.isArray(existing)) {
    throw new TautError(
      "INVALID_PATCH_TARGET",
      `Patch table target '${last.key}' is not an array`,
      0,
      1,
      1,
    );
  }
  return existing;
}

function rowMatchesPk(
  row: TautValue,
  pkColumns: readonly string[],
  pkValues: readonly TautValue[],
): boolean {
  if (typeof row !== "object" || row === null || Array.isArray(row) || isBlobRef(row)) {
    return false;
  }
  for (let i = 0; i < pkColumns.length; i++) {
    const col = pkColumns[i]!;
    if (!hasOwn(row, col) || row[col] !== pkValues[i]) {
      return false;
    }
  }
  return true;
}

function applySingleOp(root: TautObject, op: PatchOp): void {
  switch (op.op) {
    case "set_kv": {
      const target = resolveObjectPath(root, op.path, true)!;
      setOwn(target, op.key, deepClone(op.value));
      return;
    }
    case "del_key": {
      const target = resolveObjectPath(root, op.path, false);
      if (target !== null && hasOwn(target, op.key)) {
        delete target[op.key];
      }
      return;
    }
    case "del_section": {
      if (op.path.length === 0) return;
      const parent = resolveObjectPath(root, op.path.slice(0, -1), false);
      const last = op.path[op.path.length - 1]!;
      if (parent !== null && hasOwn(parent, last.key)) {
        delete parent[last.key];
      }
      return;
    }
    case "upsert_row": {
      const table = resolveTableArray(root, op.path, true);
      if (table === null) {
        throw new TautError("INVALID_PATCH_TARGET", "Table patch requires a path target", 0, 1, 1);
      }
      const pkIndices: number[] = [];
      const pkColumns: string[] = [];
      const pkValues: TautValue[] = [];
      for (let i = 0; i < op.columns.length; i++) {
        const col = op.columns[i]!;
        if (col.isPrimaryKey) {
          const val = op.cells[i]!;
          if (val === ABSENT) {
            throw new TautError("INVALID_PATCH_TARGET", `Primary key '${col.name}' cannot be absent (~)`, 0, 1, 1);
          }
          pkIndices.push(i);
          pkColumns.push(col.name);
          pkValues.push(val);
        }
      }
      if (pkIndices.length === 0) {
        throw new TautError(
          "INVALID_PATCH_TARGET",
          "Patch table upsert requires at least one primary key (!) column",
          0,
          1,
          1,
        );
      }

      const matchIdx = table.findIndex((r) => rowMatchesPk(r, pkColumns, pkValues));
      if (matchIdx !== -1) {
        const existingRow = table[matchIdx] as TautObject;
        for (let i = 0; i < op.columns.length; i++) {
          const col = op.columns[i]!;
          const cell = op.cells[i]!;
          if (cell === ABSENT) {
            if (hasOwn(existingRow, col.name)) {
              delete existingRow[col.name];
            }
          } else {
            setOwn(existingRow, col.name, deepClone(cell));
          }
        }
      } else {
        const newRow: TautObject = {};
        for (let i = 0; i < op.columns.length; i++) {
          const col = op.columns[i]!;
          const cell = op.cells[i]!;
          if (cell !== ABSENT) {
            setOwn(newRow, col.name, deepClone(cell));
          }
        }
        table.push(newRow);
      }
      return;
    }
    case "del_row": {
      const table = resolveTableArray(root, op.path, false);
      if (table === null) return;
      const idx = table.findIndex((r) => rowMatchesPk(r, op.pkColumns, op.pkValues));
      if (idx !== -1) {
        table.splice(idx, 1);
      }
      return;
    }
  }
}

/**
 * Applies a Layer 2 `%mode patch` TAUT document non-destructively onto `base`,
 * returning a newly cloned patched value.
 */
export function applyPatch<T extends TautValue = TautValue>(
  base: T,
  patchInput: string,
): T {
  const parsed = internalParse(patchInput, false, false);
  if (parsed.error !== null) {
    throw parsed.error;
  }
  if (parsed.meta.mode !== "patch") {
    throw new TautError(
      "PATCH_OP_IN_FULL_MODE",
      "applyPatch() requires '%mode patch' in the patch document envelope",
      0,
      1,
      1,
    );
  }

  const cloned = deepClone(base);
  if (typeof cloned !== "object" || cloned === null || Array.isArray(cloned) || isBlobRef(cloned)) {
    throw new TautError(
      "INVALID_PATCH_TARGET",
      "applyPatch() base value must be an object",
      0,
      1,
      1,
    );
  }

  for (const op of parsed.patchOps) {
    applySingleOp(cloned as TautObject, op);
  }

  return cloned as T;
}
