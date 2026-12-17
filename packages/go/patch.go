package taut

import "fmt"

// ApplyPatch applies a Layer 2 `%mode patch` TAUT document onto a cloned base value.
func ApplyPatch(base any, patchInput string) (any, error) {
	out := internalParse(patchInput, false, false)
	if out.err != nil {
		return nil, out.err
	}
	if out.meta.Mode != "patch" {
		return nil, newError(ErrPatchOpInFullMode, "ApplyPatch requires a document with '%mode patch'", 0, 1, 1)
	}

	root := deepCloneValue(base)

	for _, op := range out.patchOps {
		switch op.kind {
		case patchSetKV:
			target, err := resolvePatchObject(&root, op.path, true)
			if err != nil {
				return nil, err
			}
			target[op.key] = deepCloneValue(op.value)

		case patchDelKey:
			target, err := resolvePatchObject(&root, op.path, false)
			if err == nil && target != nil {
				delete(target, op.key)
			}

		case patchDelSection:
			if len(op.path) == 0 {
				root = map[string]any{}
				continue
			}
			parentPath := op.path[:len(op.path)-1]
			last := op.path[len(op.path)-1]
			parent, err := resolvePatchObject(&root, parentPath, false)
			if err == nil && parent != nil {
				delete(parent, last.key)
			}

		case patchUpsertRow:
			arr, setArr, err := resolvePatchArray(&root, op.path, true)
			if err != nil {
				return nil, err
			}

			var pkCols []string
			var pkVals []any
			for i, col := range op.columns {
				if col.IsPrimaryKey {
					pkCols = append(pkCols, col.Name)
					if i < len(op.cells) && !op.cells[i].absent {
						pkVals = append(pkVals, op.cells[i].value)
					} else {
						pkVals = append(pkVals, nil)
					}
				}
			}

			matchIdx := -1
			if len(pkCols) > 0 {
				for idx, elem := range arr {
					rowObj, ok := elem.(map[string]any)
					if !ok {
						continue
					}
					matched := true
					for i, pkName := range pkCols {
						existing, exists := rowObj[pkName]
						if !exists || !valuesEqual(existing, pkVals[i]) {
							matched = false
							break
						}
					}
					if matched {
						matchIdx = idx
						break
					}
				}
			}

			if matchIdx >= 0 {
				rowObj := arr[matchIdx].(map[string]any)
				for i, col := range op.columns {
					if i < len(op.cells) {
						if op.cells[i].absent {
							delete(rowObj, col.Name)
						} else {
							rowObj[col.Name] = deepCloneValue(op.cells[i].value)
						}
					}
				}
			} else {
				rowObj := make(map[string]any, len(op.columns))
				for i, col := range op.columns {
					if i < len(op.cells) && !op.cells[i].absent {
						rowObj[col.Name] = deepCloneValue(op.cells[i].value)
					}
				}
				arr = append(arr, rowObj)
				setArr(arr)
			}

		case patchDelRow:
			arr, setArr, err := resolvePatchArray(&root, op.path, false)
			if err != nil || arr == nil {
				continue
			}
			filtered := make([]any, 0, len(arr))
			for _, elem := range arr {
				rowObj, ok := elem.(map[string]any)
				if !ok {
					filtered = append(filtered, elem)
					continue
				}
				matched := true
				for i, pkName := range op.pkColumns {
					existing, exists := rowObj[pkName]
					if !exists || !valuesEqual(existing, op.pkValues[i]) {
						matched = false
						break
					}
				}
				if !matched {
					filtered = append(filtered, elem)
				}
			}
			setArr(filtered)
		}
	}

	return root, nil
}

func resolvePatchObject(root *any, path []pathSegment, createMissing bool) (map[string]any, *Error) {
	if *root == nil {
		if !createMissing {
			return nil, newError(ErrInvalidPatchTarget, "Patch base is nil", 0, 1, 1)
		}
		*root = map[string]any{}
	}
	cur := *root
	for _, seg := range path {
		if seg.key == "" && seg.cursor {
			arr, ok := cur.([]any)
			if !ok || len(arr) == 0 {
				return nil, newError(ErrInvalidPatchTarget, "Patch root cursor target missing", 0, 1, 1)
			}
			cur = arr[len(arr)-1]
			continue
		}
		obj, ok := cur.(map[string]any)
		if !ok {
			return nil, newError(ErrInvalidPatchTarget, fmt.Sprintf("Patch path '%s' conflicts with non-object", seg.key), 0, 1, 1)
		}
		if seg.cursor {
			val, exists := obj[seg.key]
			if !exists {
				return nil, newError(ErrInvalidPatchTarget, fmt.Sprintf("Patch cursor '%s[]' does not exist", seg.key), 0, 1, 1)
			}
			arr, ok := val.([]any)
			if !ok || len(arr) == 0 {
				return nil, newError(ErrInvalidPatchTarget, fmt.Sprintf("Patch cursor '%s[]' is empty", seg.key), 0, 1, 1)
			}
			cur = arr[len(arr)-1]
		} else {
			val, exists := obj[seg.key]
			if !exists {
				if !createMissing {
					return nil, newError(ErrInvalidPatchTarget, fmt.Sprintf("Patch path '%s' does not exist", seg.key), 0, 1, 1)
				}
				next := map[string]any{}
				obj[seg.key] = next
				cur = next
			} else {
				cur = val
			}
		}
	}
	obj, ok := cur.(map[string]any)
	if !ok {
		return nil, newError(ErrInvalidPatchTarget, "Patch target is not an object", 0, 1, 1)
	}
	return obj, nil
}

func resolvePatchArray(root *any, path []pathSegment, createMissing bool) ([]any, func([]any), *Error) {
	if len(path) == 0 {
		if *root == nil && createMissing {
			*root = []any{}
		}
		arr, ok := (*root).([]any)
		if !ok {
			return nil, nil, newError(ErrInvalidPatchTarget, "Patch root is not an array", 0, 1, 1)
		}
		return arr, func(updated []any) { *root = updated }, nil
	}
	parentPath := path[:len(path)-1]
	last := path[len(path)-1]
	parent, err := resolvePatchObject(root, parentPath, createMissing)
	if err != nil {
		return nil, nil, err
	}
	val, exists := parent[last.key]
	if !exists {
		if !createMissing {
			return nil, nil, nil
		}
		arr := []any{}
		parent[last.key] = arr
		return arr, func(updated []any) { parent[last.key] = updated }, nil
	}
	arr, ok := val.([]any)
	if !ok {
		return nil, nil, newError(ErrInvalidPatchTarget, fmt.Sprintf("Patch target '%s' is not an array", last.key), 0, 1, 1)
	}
	return arr, func(updated []any) { parent[last.key] = updated }, nil
}
