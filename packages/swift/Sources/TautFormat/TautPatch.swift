import Foundation

internal enum TautPatch {
    private static func rowMatchesPk(
        _ row: TautValue,
        pkColumns: [String],
        pkValues: [TautValue]
    ) -> Bool {
        guard case .object(let dict) = row else { return false }
        for i in 0..<pkColumns.count {
            guard dict[pkColumns[i]] == pkValues[i] else { return false }
        }
        return true
    }

    private static func mutateObjectPath(
        _ root: inout [String: TautValue],
        path: [PathSegment],
        createMissing: Bool,
        action: (inout [String: TautValue]) throws -> Void
    ) throws {
        guard !path.isEmpty else {
            try action(&root)
            return
        }
        let seg = path[0]
        let rest = Array(path.dropFirst())
        if seg.cursor {
            guard case .array(var arr) = root[seg.key], !arr.isEmpty else { return }
            guard case .object(var lastObj) = arr[arr.count - 1] else { return }
            try mutateObjectPath(&lastObj, path: rest, createMissing: createMissing, action: action)
            arr[arr.count - 1] = .object(lastObj)
            root[seg.key] = .array(arr)
        } else {
            if let existing = root[seg.key] {
                guard case .object(var child) = existing else {
                    throw TautError(
                        code: .pathConflict,
                        message: "Patch path segment '\(seg.key)' conflicts with non-object value",
                        offset: 0,
                        line: 1,
                        column: 1
                    )
                }
                try mutateObjectPath(&child, path: rest, createMissing: createMissing, action: action)
                root[seg.key] = .object(child)
            } else if createMissing {
                var child: [String: TautValue] = [:]
                try mutateObjectPath(&child, path: rest, createMissing: createMissing, action: action)
                root[seg.key] = .object(child)
            }
        }
    }

    private static func mutateTableArray(
        _ root: inout [String: TautValue],
        path: [PathSegment],
        createMissing: Bool,
        action: (inout [TautValue]) throws -> Void
    ) throws {
        guard let last = path.last else {
            throw TautError(code: .invalidPatchTarget, message: "Table patch requires a path target", offset: 0, line: 1, column: 1)
        }
        let parentPath = Array(path.dropLast())
        try mutateObjectPath(&root, path: parentPath, createMissing: createMissing) { parent in
            if let existing = parent[last.key] {
                guard case .array(var arr) = existing else {
                    throw TautError(
                        code: .invalidPatchTarget,
                        message: "Patch table target '\(last.key)' is not an array",
                        offset: 0,
                        line: 1,
                        column: 1
                    )
                }
                try action(&arr)
                parent[last.key] = .array(arr)
            } else if createMissing {
                var arr: [TautValue] = []
                try action(&arr)
                parent[last.key] = .array(arr)
            }
        }
    }

    private static func applySingleOp(_ root: inout [String: TautValue], op: PatchOp) throws {
        switch op {
        case .setKv(let path, let key, let value):
            try mutateObjectPath(&root, path: path, createMissing: true) { target in
                target[key] = value
            }
        case .delKey(let path, let key):
            try mutateObjectPath(&root, path: path, createMissing: false) { target in
                target.removeValue(forKey: key)
            }
        case .delSection(let path):
            guard let last = path.last else { return }
            try mutateObjectPath(&root, path: Array(path.dropLast()), createMissing: false) { parent in
                parent.removeValue(forKey: last.key)
            }
        case .upsertRow(let path, let columns, let cells):
            var pkColumns: [String] = []
            var pkValues: [TautValue] = []
            for i in 0..<columns.count where columns[i].isPrimaryKey {
                guard case .value(let v) = cells[i] else {
                    throw TautError(
                        code: .invalidPatchTarget,
                        message: "Primary key '\(columns[i].name)' cannot be absent (~)",
                        offset: 0,
                        line: 1,
                        column: 1
                    )
                }
                pkColumns.append(columns[i].name)
                pkValues.append(v)
            }
            if pkColumns.isEmpty {
                throw TautError(
                    code: .invalidPatchTarget,
                    message: "Patch table upsert requires at least one primary key (!) column",
                    offset: 0,
                    line: 1,
                    column: 1
                )
            }

            try mutateTableArray(&root, path: path, createMissing: true) { table in
                if let idx = table.firstIndex(where: { rowMatchesPk($0, pkColumns: pkColumns, pkValues: pkValues) }),
                   case .object(var existingRow) = table[idx] {
                    for i in 0..<columns.count {
                        let colName = columns[i].name
                        switch cells[i] {
                        case .absent:
                            existingRow.removeValue(forKey: colName)
                        case .value(let v):
                            existingRow[colName] = v
                        }
                    }
                    table[idx] = .object(existingRow)
                } else {
                    var newRow: [String: TautValue] = [:]
                    for i in 0..<columns.count {
                        if case .value(let v) = cells[i] {
                            newRow[columns[i].name] = v
                        }
                    }
                    table.append(.object(newRow))
                }
            }
        case .delRow(let path, let pkColumns, let pkValues):
            try mutateTableArray(&root, path: path, createMissing: false) { table in
                if let idx = table.firstIndex(where: { rowMatchesPk($0, pkColumns: pkColumns, pkValues: pkValues) }) {
                    table.remove(at: idx)
                }
            }
        }
    }

    static func applyPatch(_ base: TautValue, patch patchInput: String) throws -> TautValue {
        let parsed = TautParser.internalParse(patchInput, coreOnly: false, recoverMode: false)
        if let err = parsed.error {
            throw err
        }
        guard parsed.meta.mode == .patch else {
            throw TautError(
                code: .patchOpInFullMode,
                message: "applyPatch() requires '%mode patch' in the patch document envelope",
                offset: 0,
                line: 1,
                column: 1
            )
        }
        guard case .object(var copy) = base else {
            throw TautError(
                code: .invalidPatchTarget,
                message: "applyPatch() base value must be an object",
                offset: 0,
                line: 1,
                column: 1
            )
        }
        for op in parsed.patchOps {
            try applySingleOp(&copy, op: op)
        }
        return .object(copy)
    }
}
