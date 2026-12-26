use std::collections::BTreeMap;
use std::fs;
use std::path::{Path, PathBuf};

use taut_format::{
    apply_patch, fnv1a64_base36, format, from_json, parse, parse_core, parse_json, recover,
    stringify, to_json, ParseOptions, StreamRecordKind, StringifyOptions, TautBlobRef,
    TautErrorCode, TautMeta, TautStreamParser, TautValue,
};

fn conformance_dir() -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR")).join("../../spec/conformance")
}

fn load_fixture_files(subdir: &str) -> Vec<(String, Vec<TautValue>)> {
    let dir = conformance_dir().join(subdir);
    let mut entries: Vec<PathBuf> = fs::read_dir(&dir)
        .unwrap_or_else(|e| panic!("Failed to read {}: {}", dir.display(), e))
        .filter_map(|e| e.ok().map(|x| x.path()))
        .filter(|p| p.extension().and_then(|s| s.to_str()) == Some("json"))
        .collect();
    entries.sort();

    entries
        .into_iter()
        .map(|p| {
            let name = p.file_name().unwrap().to_string_lossy().to_string();
            let raw = fs::read_to_string(&p).expect("read fixture");
            let doc = parse_json(&raw).unwrap_or_else(|e| panic!("parse {}: {}", name, e));
            let cases = doc
                .as_object()
                .unwrap()
                .get("cases")
                .unwrap()
                .as_array()
                .unwrap()
                .clone();
            (name, cases)
        })
        .collect()
}

fn meta_to_value(meta: &TautMeta) -> TautValue {
    let mut map = BTreeMap::new();
    if let Some(v) = meta.v {
        map.insert("v".to_string(), TautValue::number(v));
    }
    if let Some(ref mode) = meta.mode {
        map.insert("mode".to_string(), TautValue::String(mode.clone()));
    }
    if let Some(ref counts) = meta.count {
        let mut cmap = BTreeMap::new();
        for (k, v) in counts {
            cmap.insert(k.clone(), TautValue::number(*v));
        }
        map.insert("count".to_string(), TautValue::Object(cmap));
    }
    if let Some(ref schema) = meta.schema {
        map.insert("schema".to_string(), TautValue::String(schema.clone()));
    }
    if let Some(ref src) = meta.src {
        map.insert("src".to_string(), TautValue::String(src.clone()));
    }
    for (k, v) in &meta.extra {
        map.insert(k.clone(), v.clone());
    }
    TautValue::Object(map)
}

fn convert_expected_blobs(val: &TautValue) -> TautValue {
    match val {
        TautValue::Array(arr) => TautValue::Array(arr.iter().map(convert_expected_blobs).collect()),
        TautValue::Object(map) => {
            if map.get("kind").and_then(|v| v.as_str()) == Some("blob_ref") {
                let scheme = map
                    .get("scheme")
                    .and_then(|v| v.as_str())
                    .unwrap_or("")
                    .to_string();
                let id = map
                    .get("id")
                    .and_then(|v| v.as_str())
                    .unwrap_or("")
                    .to_string();
                let mut params = BTreeMap::new();
                if let Some(pmap) = map.get("params").and_then(|v| v.as_object()) {
                    for (k, v) in pmap {
                        if let Some(s) = v.as_str() {
                            params.insert(k.clone(), s.to_string());
                        }
                    }
                }
                return TautValue::BlobRef(TautBlobRef { scheme, id, params });
            }
            let mut out = BTreeMap::new();
            for (k, v) in map {
                out.insert(k.clone(), convert_expected_blobs(v));
            }
            TautValue::Object(out)
        }
        other => other.clone(),
    }
}

#[test]
fn conformance_valid_suite() {
    let mut count = 0usize;
    for (file, cases) in load_fixture_files("valid") {
        for case in cases {
            let obj = case.as_object().unwrap();
            let id = obj.get("id").unwrap().as_str().unwrap();
            let input = obj.get("input").unwrap().as_str().unwrap();
            let expected = obj.get("expected").unwrap();

            let actual = parse_core(input)
                .unwrap_or_else(|e| panic!("[{}/{}] parse_core failed: {}", file, id, e));
            assert_eq!(
                &actual, expected,
                "[{}/{}] mismatch\nactual: {:?}\nexpected: {:?}",
                file, id, actual, expected
            );
            count += 1;
        }
    }
    assert!(count >= 40, "Expected at least 40 valid cases, got {}", count);
}

#[test]
fn conformance_invalid_suite() {
    let mut count = 0usize;
    for (file, cases) in load_fixture_files("invalid") {
        for case in cases {
            let obj = case.as_object().unwrap();
            let id = obj.get("id").unwrap().as_str().unwrap();
            let input = obj.get("input").unwrap().as_str().unwrap();

            let res = parse_core(input);
            assert!(
                res.is_err(),
                "[{}/{}] expected error, got Ok({:?})",
                file,
                id,
                res.ok()
            );
            count += 1;
        }
    }
    assert!(count >= 20, "Expected at least 20 invalid cases, got {}", count);
}

#[test]
fn conformance_roundtrip_suite() {
    let mut count = 0usize;
    let opts = StringifyOptions::default();
    for (file, cases) in load_fixture_files("roundtrip") {
        for case in cases {
            let obj = case.as_object().unwrap();
            let id = obj.get("id").unwrap().as_str().unwrap();
            let json_val = obj.get("json").unwrap();

            let serialized = stringify(json_val, &opts)
                .unwrap_or_else(|e| panic!("[{}/{}] stringify failed: {}", file, id, e));

            if let Some(canonical) = obj.get("canonical").and_then(|v| v.as_str()) {
                assert_eq!(
                    serialized, canonical,
                    "[{}/{}] canonical mismatch",
                    file, id
                );
            }

            if obj.get("expectInterning").and_then(|v| v.as_bool()) == Some(true) {
                if let Some(strs) = obj.get("internedStrings").and_then(|v| v.as_array()) {
                    for s_val in strs {
                        let s = s_val.as_str().unwrap();
                        let h = &fnv1a64_base36(s)[1..5];
                        let needle = format!("${} {}\n", h, taut_format::json::quote_json_string(s));
                        assert!(
                            serialized.contains(&needle),
                            "[{}/{}] missing expected dict entry {}",
                            file,
                            id,
                            needle
                        );
                    }
                }
            }

            let reparsed = parse_core(&serialized)
                .unwrap_or_else(|e| panic!("[{}/{}] reparse failed: {}", file, id, e));
            assert_eq!(&reparsed, json_val, "[{}/{}] roundtrip mismatch", file, id);

            let reserialized = stringify(&reparsed, &opts).unwrap();
            assert_eq!(reserialized, serialized, "[{}/{}] idempotence mismatch", file, id);

            if let (Some(non_canon), Some(canonical)) = (
                obj.get("nonCanonicalInput").and_then(|v| v.as_str()),
                obj.get("canonical").and_then(|v| v.as_str()),
            ) {
                let formatted = format(non_canon, &opts)
                    .unwrap_or_else(|e| panic!("[{}/{}] format failed: {}", file, id, e));
                assert_eq!(formatted, canonical, "[{}/{}] format mismatch", file, id);
            }
            count += 1;
        }
    }
    assert!(count >= 25, "Expected at least 25 roundtrip cases, got {}", count);
}

#[test]
fn conformance_truncation_suite() {
    let mut count = 0usize;
    for (file, cases) in load_fixture_files("truncation") {
        for case in cases {
            let obj = case.as_object().unwrap();
            let id = obj.get("id").unwrap().as_str().unwrap();
            let input = obj.get("input").unwrap().as_str().unwrap();
            let exp = obj.get("expected").unwrap().as_object().unwrap();

            let res = recover(input, ParseOptions::default());
            let expect_error = exp.get("expectError").unwrap().as_bool().unwrap();
            if expect_error {
                assert!(
                    res.error.is_some(),
                    "[{}/{}] expected error in recovery, got {:?}",
                    file,
                    id,
                    res
                );
                assert!(!res.truncated, "[{}/{}] expected truncated=false on error", file, id);
            } else {
                assert!(
                    res.error.is_none(),
                    "[{}/{}] unexpected error: {:?}",
                    file,
                    id,
                    res.error
                );
                let exp_trunc = exp.get("truncated").unwrap().as_bool().unwrap();
                let exp_sec = exp.get("activeSection").unwrap().as_str().map(|s| s.to_string());
                let exp_val = exp.get("value").unwrap();
                assert_eq!(res.truncated, exp_trunc, "[{}/{}] truncated mismatch", file, id);
                assert_eq!(
                    res.active_section, exp_sec,
                    "[{}/{}] active_section mismatch",
                    file, id
                );
                if matches!(exp_val, TautValue::Null) {
                    assert!(
                        res.value.is_none() || res.value == Some(TautValue::Null),
                        "[{}/{}] expected null/none value, got {:?}",
                        file,
                        id,
                        res.value
                    );
                } else {
                    assert_eq!(
                        res.value.as_ref(),
                        Some(exp_val),
                        "[{}/{}] recovered value mismatch",
                        file,
                        id
                    );
                }
            }
            count += 1;
        }
    }
    assert!(count >= 7, "Expected at least 7 truncation cases, got {}", count);
}

#[test]
fn conformance_layer2_suite() {
    let mut count = 0usize;
    for (file, cases) in load_fixture_files("layer2") {
        for case in cases {
            let obj = case.as_object().unwrap();
            let id = obj.get("id").unwrap().as_str().unwrap();
            let kind = obj.get("kind").unwrap().as_str().unwrap();

            match kind {
                "envelope" => {
                    let input = obj.get("input").unwrap().as_str().unwrap();
                    let res = parse(input, ParseOptions { core_only: false })
                        .unwrap_or_else(|e| panic!("[{}/{}] parse failed: {}", file, id, e));
                    assert_eq!(
                        res.truncated,
                        obj.get("expectedTruncated").unwrap().as_bool().unwrap(),
                        "[{}/{}] truncated mismatch",
                        file,
                        id
                    );
                    assert_eq!(
                        &meta_to_value(&res.meta),
                        obj.get("expectedMeta").unwrap(),
                        "[{}/{}] meta mismatch",
                        file,
                        id
                    );
                    assert_eq!(
                        &res.data,
                        obj.get("expectedData").unwrap(),
                        "[{}/{}] data mismatch",
                        file,
                        id
                    );
                }
                "patch" => {
                    let base = obj.get("base").unwrap();
                    let patch_str = obj.get("patch").unwrap().as_str().unwrap();
                    let expected = obj.get("expected").unwrap();
                    let patched = apply_patch(base, patch_str)
                        .unwrap_or_else(|e| panic!("[{}/{}] apply_patch failed: {}", file, id, e));
                    assert_eq!(&patched, expected, "[{}/{}] patch mismatch", file, id);
                }
                "blob" => {
                    let input = obj.get("input").unwrap().as_str().unwrap();
                    let expected = convert_expected_blobs(obj.get("expectedData").unwrap());
                    let res = parse(input, ParseOptions { core_only: false })
                        .unwrap_or_else(|e| panic!("[{}/{}] blob parse failed: {}", file, id, e));
                    assert_eq!(res.data, expected, "[{}/{}] blob data mismatch", file, id);
                    assert!(
                        parse_core(input).is_err(),
                        "[{}/{}] blob must fail in core_only mode",
                        file,
                        id
                    );
                }
                other => panic!("Unknown layer2 kind: {}", other),
            }
            count += 1;
        }
    }
    assert!(count >= 4, "Expected at least 4 layer2 cases, got {}", count);
}

#[test]
fn streaming_parser_emits_rows_incrementally() {
    let doc = "@users[id!:i name:s]\n1 Alice\n2 Bob\n3 Carol\n@.\n";
    let mut stream = TautStreamParser::new(ParseOptions::default(), true);
    let mut emitted = Vec::new();
    for ch in doc.as_bytes().chunks(7) {
        let s = std::str::from_utf8(ch).unwrap();
        emitted.extend(stream.push(s));
    }
    let final_res = stream.finish();
    assert!(!final_res.truncated);
    assert!(stream.is_complete());
    assert_eq!(emitted.len(), 3);
    assert_eq!(emitted[0].kind, StreamRecordKind::Row);
    assert_eq!(emitted[0].section.as_deref(), Some("users"));
}

#[test]
fn json_bridge_and_deterministic_fuzz_roundtrip() {
    let raw_json = r#"{"users":[{"id":1,"name":"Alice","active":true},{"id":2,"name":"Bob","active":false}]}"#;
    let taut = from_json(raw_json, &StringifyOptions::default()).unwrap();
    let back_json = to_json(&taut).unwrap();
    assert_eq!(parse_json(&back_json).unwrap(), parse_json(raw_json).unwrap());

    // Deterministic Xorshift64 fuzzing across 1,500 nested structures
    let mut seed: u64 = 0x9e3779b97f4a7c15;
    let mut next_u64 = || {
        seed ^= seed << 13;
        seed ^= seed >> 7;
        seed ^= seed << 17;
        seed
    };

    let opts = StringifyOptions::default();
    for i in 0..1500 {
        let mut root = BTreeMap::new();
        let rows_n = (next_u64() % 6) as usize;
        let mut rows = Vec::with_capacity(rows_n);
        for r in 0..rows_n {
            let mut row = BTreeMap::new();
            row.insert("id".to_string(), TautValue::number((r + 1) as f64));
            if next_u64() % 3 != 0 {
                let s = match next_u64() % 5 {
                    0 => "true".to_string(),
                    1 => "0123".to_string(),
                    2 => "line1\nline2".to_string(),
                    3 => "shared/engineering/platform/service/endpoint".to_string(),
                    _ => format!("user_{}_{}", i, r),
                };
                row.insert("label".to_string(), TautValue::String(s));
            }
            if next_u64() % 2 == 0 {
                row.insert("flag".to_string(), TautValue::Bool(next_u64() % 2 == 0));
            } else {
                row.insert("flag".to_string(), TautValue::Null);
            }
            rows.push(TautValue::Object(row));
        }
        root.insert("items".to_string(), TautValue::Array(rows));
        root.insert("count".to_string(), TautValue::number(i as f64));

        let val = TautValue::Object(root);
        let serialized = stringify(&val, &opts).unwrap();
        let reparsed = parse_core(&serialized).unwrap();
        assert_eq!(reparsed, val, "Fuzz roundtrip failed on iteration {}", i);
    }
}

#[test]
fn rejects_excessive_inline_nesting_depth() {
    let deep_arr = format!("@= {}{}", "[".repeat(2000), "]".repeat(2000));
    let err_arr = parse_core(&deep_arr).expect_err("expected MAX_DEPTH_EXCEEDED for arrays");
    assert_eq!(err_arr.code, TautErrorCode::MaxDepthExceeded);

    let deep_obj = format!("@= {}1{}", "{a ".repeat(2000), "}".repeat(2000));
    let err_obj = parse_core(&deep_obj).expect_err("expected MAX_DEPTH_EXCEEDED for objects");
    assert_eq!(err_obj.code, TautErrorCode::MaxDepthExceeded);
}
