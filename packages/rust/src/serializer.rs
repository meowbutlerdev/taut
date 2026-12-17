use std::collections::{BTreeSet, HashMap};

use crate::error::{TautError, TautErrorCode};
use crate::hash::{build_intern_dictionary, utf8_byte_length};
use crate::json::{format_js_number, quote_json_string};
use crate::parser::parse_core;
use crate::value::{StringifyOptions, TautMeta, TautObject, TautValue};

const MIN_INLINE_OBJECT_PATH_LEN: usize = 16;

fn is_reserved_word(s: &str) -> bool {
    matches!(s, "true" | "false" | "null")
}

fn is_bare_key(s: &str) -> bool {
    let mut bytes = s.bytes();
    let Some(first) = bytes.next() else {
        return false;
    };
    if !(first.is_ascii_alphabetic() || first == b'_') {
        return false;
    }
    bytes.all(|b| b.is_ascii_alphanumeric() || b == b'_' || b == b'-')
}

fn is_bare_value(s: &str) -> bool {
    let mut bytes = s.bytes();
    let Some(first) = bytes.next() else {
        return false;
    };
    if !(first.is_ascii_alphabetic() || first == b'_') {
        return false;
    }
    bytes.all(|b| b.is_ascii_alphanumeric() || matches!(b, b'_' | b'-' | b'.' | b'/' | b':'))
}

fn can_use_multiline(s: &str) -> bool {
    if !s.contains('\n') {
        return false;
    }
    for b in s.bytes() {
        if b == b'\r' {
            return false;
        }
        if b < 0x20 && b != b'\n' && b != b'\t' {
            return false;
        }
    }
    true
}

fn format_key(key: &str) -> String {
    if is_bare_key(key) && !is_reserved_word(key) {
        key.to_string()
    } else {
        quote_json_string(key)
    }
}

fn format_number(n: f64) -> Result<String, TautError> {
    format_js_number(n)
        .map_err(|msg| TautError::new(TautErrorCode::InvalidNumber, msg, 0, 1, 1))
}

fn format_scalar_value(
    v: &TautValue,
    dict: &HashMap<String, String>,
) -> Result<String, TautError> {
    match v {
        TautValue::Null => Ok("null".to_string()),
        TautValue::Bool(b) => Ok(if *b { "true" } else { "false" }.to_string()),
        TautValue::Number(n) => format_number(*n),
        TautValue::String(s) => {
            if let Some(alias) = dict.get(s) {
                return Ok(format!("${}", alias));
            }
            if is_bare_value(s) && !is_reserved_word(s) {
                Ok(s.clone())
            } else {
                Ok(quote_json_string(s))
            }
        }
        TautValue::BlobRef(blob) => {
            let mut s = format!("&{}:{}", blob.scheme, blob.id);
            for (k, v) in &blob.params {
                s.push(';');
                s.push_str(k);
                s.push('=');
                s.push_str(v);
            }
            Ok(s)
        }
        TautValue::Array(arr) => {
            if arr.is_empty() {
                return Ok("[]".to_string());
            }
            let mut parts = Vec::with_capacity(arr.len());
            for el in arr {
                parts.push(format_scalar_value(el, dict)?);
            }
            Ok(format!("[{}]", parts.join(" ")))
        }
        TautValue::Object(map) => {
            if map.is_empty() {
                return Ok("{}".to_string());
            }
            let mut parts = Vec::with_capacity(map.len());
            for (k, val) in map {
                parts.push(format!("{} {}", format_key(k), format_scalar_value(val, dict)?));
            }
            Ok(format!("{{{}}}", parts.join(" ")))
        }
    }
}

fn format_multiline(s: &str) -> String {
    let mut out = String::from("|\n");
    for line in s.split('\n') {
        out.push('|');
        out.push_str(line);
        out.push('\n');
    }
    out
}

fn is_primitive(v: &TautValue) -> bool {
    !matches!(v, TautValue::Array(_) | TautValue::Object(_))
}

fn is_compact_inline_value(v: &TautValue) -> bool {
    match v {
        TautValue::Null | TautValue::Bool(_) | TautValue::Number(_) | TautValue::BlobRef(_) => true,
        TautValue::String(s) => !can_use_multiline(s),
        TautValue::Array(arr) => arr.iter().all(|el| {
            is_primitive(el) && !matches!(el, TautValue::String(s) if can_use_multiline(s))
        }),
        TautValue::Object(map) => {
            map.len() <= 4
                && map.values().all(|child| {
                    is_primitive(child)
                        && !matches!(child, TautValue::String(s) if can_use_multiline(s))
                })
        }
    }
}

fn is_object_array(arr: &[TautValue]) -> bool {
    !arr.is_empty() && arr.iter().all(|el| el.is_object())
}

fn is_table_eligible(arr: &[TautValue]) -> bool {
    if arr.len() < 2 {
        return false;
    }
    let mut col_count = 0usize;
    for el in arr {
        let Some(map) = el.as_object() else {
            return false;
        };
        if map.is_empty() {
            return false;
        }
        for val in map.values() {
            col_count += 1;
            if !is_compact_inline_value(val) {
                return false;
            }
        }
    }
    col_count > 0
}

fn collect_string_frequencies(
    v: &TautValue,
    counts: &mut HashMap<String, usize>,
) -> Result<(), TautError> {
    match v {
        TautValue::String(s) => {
            if !can_use_multiline(s) {
                *counts.entry(s.clone()).or_insert(0) += 1;
            }
        }
        TautValue::Number(n) => {
            if !n.is_finite() {
                return Err(TautError::new(
                    TautErrorCode::InvalidNumber,
                    format!("TAUT cannot serialize non-finite number: {n}"),
                    0,
                    1,
                    1,
                ));
            }
        }
        TautValue::Array(arr) => {
            for el in arr {
                collect_string_frequencies(el, counts)?;
            }
        }
        TautValue::Object(map) => {
            for val in map.values() {
                collect_string_frequencies(val, counts)?;
            }
        }
        _ => {}
    }
    Ok(())
}

fn select_interned_strings(
    v: &TautValue,
) -> Result<(HashMap<String, String>, Vec<(String, String)>), TautError> {
    let mut counts = HashMap::new();
    collect_string_frequencies(v, &mut counts)?;

    let mut candidates = Vec::new();
    for (s, freq) in counts {
        if freq < 2 {
            continue;
        }
        let bytes = utf8_byte_length(&s) as isize;
        let f = freq as isize;
        if (bytes - 14) * f > bytes + 18 {
            candidates.push(s);
        }
    }
    Ok(build_intern_dictionary(&candidates))
}

fn emit_envelope(meta: &TautMeta, out: &mut String) -> Result<(), TautError> {
    if let Some(v) = meta.v {
        out.push_str("%v ");
        out.push_str(&format_number(v)?);
        out.push('\n');
    }
    if let Some(ref mode) = meta.mode {
        out.push_str("%mode ");
        out.push_str(mode);
        out.push('\n');
    }
    if let Some(ref counts) = meta.count {
        for (k, v) in counts {
            out.push_str("%count ");
            out.push_str(k);
            out.push('=');
            out.push_str(&format_number(*v)?);
            out.push('\n');
        }
    }
    if let Some(ref schema) = meta.schema {
        out.push_str("%schema ");
        out.push_str(&quote_json_string(schema));
        out.push('\n');
    }
    if let Some(ref src) = meta.src {
        out.push_str("%src ");
        out.push_str(&quote_json_string(src));
        out.push('\n');
    }
    Ok(())
}

fn emit_table(
    header_prefix: &str,
    rows: &[TautValue],
    dict: &HashMap<String, String>,
    out: &mut String,
) -> Result<(), TautError> {
    let mut cols_set = BTreeSet::new();
    for r in rows {
        if let Some(map) = r.as_object() {
            for k in map.keys() {
                cols_set.insert(k.clone());
            }
        }
    }
    let cols: Vec<String> = cols_set.into_iter().collect();
    let header_cols: Vec<String> = cols.iter().map(|c| format_key(c)).collect();
    out.push_str(header_prefix);
    out.push('[');
    out.push_str(&header_cols.join(" "));
    out.push_str("]\n");

    for r in rows {
        let map = r.as_object().unwrap();
        let mut cells = Vec::with_capacity(cols.len());
        for col in &cols {
            match map.get(col) {
                None => cells.push("~".to_string()),
                Some(v) => cells.push(format_scalar_value(v, dict)?),
            }
        }
        out.push_str(&cells.join(" "));
        out.push('\n');
    }
    Ok(())
}

fn should_inline_compact_object(val: &TautObject, child_path: &str) -> bool {
    child_path.len() >= MIN_INLINE_OBJECT_PATH_LEN
        && !val.is_empty()
        && is_compact_inline_value(&TautValue::Object(val.clone()))
}

fn select_hybrid_table_columns(arr: &[TautValue], path_len: usize) -> Option<Vec<String>> {
    if arr.len() < 2 {
        return None;
    }
    let mut all_keys = BTreeSet::new();
    let mut freq: HashMap<&str, usize> = HashMap::new();
    let mut all_compact: HashMap<&str, bool> = HashMap::new();

    for el in arr {
        let map = el.as_object()?;
        for (k, v) in map {
            all_keys.insert(k.as_str());
            *freq.entry(k.as_str()).or_insert(0) += 1;
            let entry = all_compact.entry(k.as_str()).or_insert(true);
            if *entry {
                *entry = is_compact_inline_value(v);
            }
        }
    }

    let min_freq = (arr.len() + 1) / 2; // ceil(len * 0.5)
    let mut hoisted: Vec<&str> = Vec::new();
    for k in &all_keys {
        if all_compact.get(k) == Some(&true) && *freq.get(k).unwrap_or(&0) >= min_freq {
            hoisted.push(*k);
        }
    }
    if hoisted.len() < 3 {
        return None;
    }

    let col_set: BTreeSet<&str> = hoisted.iter().copied().collect();
    let mut saved_chars = 0usize;
    let mut absent_count = 0usize;
    let mut resume_count = 0usize;

    for (i, el) in arr.iter().enumerate() {
        let map = el.as_object().unwrap();
        for &k in &hoisted {
            if map.contains_key(k) {
                if i > 0 {
                    saved_chars += format_key(k).len() + 1;
                }
            } else {
                absent_count += 1;
            }
        }
        let has_tail = map.keys().any(|k| !col_set.contains(k.as_str()));
        if has_tail && i + 1 < arr.len() {
            resume_count += 1;
        }
    }

    let overhead_chars = resume_count * (path_len + 5) + absent_count * 2;
    if saved_chars <= overhead_chars + 16 {
        return None;
    }

    let mut result: Vec<String> = hoisted.into_iter().map(|s| s.to_string()).collect();
    result.sort();
    Some(result)
}

fn emit_hybrid_table(
    header_prefix: &str,
    cursor_path: &str,
    rows: &[TautValue],
    cols: &[String],
    dict: &HashMap<String, String>,
    out: &mut String,
) -> Result<(), TautError> {
    let col_set: BTreeSet<&str> = cols.iter().map(|s| s.as_str()).collect();
    let header_cols: Vec<String> = cols.iter().map(|c| format_key(c)).collect();
    out.push_str(header_prefix);
    out.push('[');
    out.push_str(&header_cols.join(" "));
    out.push_str("]\n");

    let mut in_table_mode = true;

    for row in rows {
        if !in_table_mode {
            out.push_str(header_prefix);
            out.push_str("[+]\n");
            in_table_mode = true;
        }
        let map = row.as_object().unwrap();
        let mut cells = Vec::with_capacity(cols.len());
        for col in cols {
            match map.get(col) {
                None => cells.push("~".to_string()),
                Some(v) => cells.push(format_scalar_value(v, dict)?),
            }
        }
        out.push_str(&cells.join(" "));
        out.push('\n');

        let tail_keys: Vec<&String> = map
            .keys()
            .filter(|k| !col_set.contains(k.as_str()))
            .collect();
        if tail_keys.is_empty() {
            continue;
        }

        let mut extra_direct_keys = Vec::new();
        let mut section_keys = Vec::new();

        for k in tail_keys {
            let val = &map[k];
            let child_path = format!("{}.{}", cursor_path, format_key(k));
            if let Some(sub_obj) = val.as_object() {
                if !sub_obj.is_empty() && !should_inline_compact_object(sub_obj, &child_path) {
                    section_keys.push(k);
                    continue;
                }
            } else if let Some(sub_arr) = val.as_array() {
                if is_object_array(sub_arr) {
                    section_keys.push(k);
                    continue;
                }
            }
            extra_direct_keys.push(k);
        }

        if !extra_direct_keys.is_empty() {
            out.push_str(header_prefix);
            out.push_str("[.]\n");
            for k in extra_direct_keys {
                emit_kv_line(k, &map[k], dict, out)?;
            }
            in_table_mode = false;
        }

        if !section_keys.is_empty() {
            for k in section_keys {
                let val = &map[k];
                let child_path = format!("{}.{}", cursor_path, format_key(k));
                emit_section_value(val, &child_path, dict, out)?;
            }
            in_table_mode = false;
        }
    }
    Ok(())
}

fn emit_kv_line(
    k: &str,
    val: &TautValue,
    dict: &HashMap<String, String>,
    out: &mut String,
) -> Result<(), TautError> {
    out.push_str(&format_key(k));
    out.push(' ');
    if let TautValue::String(s) = val {
        if can_use_multiline(s) {
            out.push_str(&format_multiline(s));
            return Ok(());
        }
    }
    out.push_str(&format_scalar_value(val, dict)?);
    out.push('\n');
    Ok(())
}

fn emit_section_value(
    val: &TautValue,
    child_path: &str,
    dict: &HashMap<String, String>,
    out: &mut String,
) -> Result<(), TautError> {
    if let Some(sub_obj) = val.as_object() {
        emit_object_body(sub_obj, child_path, dict, out)?;
    } else if let Some(sub_arr) = val.as_array() {
        if is_table_eligible(sub_arr) {
            emit_table(&format!("@{}", child_path), sub_arr, dict, out)?;
        } else if is_object_array(sub_arr) {
            if let Some(cols) = select_hybrid_table_columns(sub_arr, child_path.len()) {
                emit_hybrid_table(
                    &format!("@{}", child_path),
                    &format!("{}[]", child_path),
                    sub_arr,
                    &cols,
                    dict,
                    out,
                )?;
            } else {
                for sub_elem in sub_arr {
                    out.push('@');
                    out.push_str(child_path);
                    out.push_str("[]\n");
                    emit_cursor_element(
                        sub_elem.as_object().unwrap(),
                        &format!("{}[]", child_path),
                        dict,
                        out,
                    )?;
                }
            }
        }
    }
    Ok(())
}

fn emit_object_body(
    obj: &TautObject,
    path_prefix: &str,
    dict: &HashMap<String, String>,
    out: &mut String,
) -> Result<(), TautError> {
    let mut direct_keys: Vec<&String> = Vec::new();
    let mut section_keys: Vec<&String> = Vec::new();
    let mut inlinable_compact_keys: Vec<&String> = Vec::new();

    for (k, val) in obj {
        let seg = format_key(k);
        let child_path = if path_prefix.is_empty() {
            seg
        } else {
            format!("{}.{}", path_prefix, seg)
        };
        if let Some(sub_obj) = val.as_object() {
            if !sub_obj.is_empty() {
                if should_inline_compact_object(sub_obj, &child_path) {
                    inlinable_compact_keys.push(k);
                } else {
                    section_keys.push(k);
                }
                continue;
            }
        } else if let Some(sub_arr) = val.as_array() {
            if is_object_array(sub_arr) {
                section_keys.push(k);
                continue;
            }
        }
        direct_keys.push(k);
    }

    let can_inline_children =
        path_prefix.is_empty() || !direct_keys.is_empty() || inlinable_compact_keys.len() >= 2;

    if can_inline_children {
        if !inlinable_compact_keys.is_empty() {
            direct_keys.extend(inlinable_compact_keys);
            direct_keys.sort();
        }
    } else if !inlinable_compact_keys.is_empty() {
        section_keys.extend(inlinable_compact_keys);
        section_keys.sort();
    }

    if !path_prefix.is_empty() && !direct_keys.is_empty() {
        out.push('@');
        out.push_str(path_prefix);
        out.push('\n');
    }

    for k in direct_keys {
        emit_kv_line(k, &obj[k], dict, out)?;
    }

    for k in section_keys {
        let seg = format_key(k);
        let child_path = if path_prefix.is_empty() {
            seg
        } else {
            format!("{}.{}", path_prefix, seg)
        };
        emit_section_value(&obj[k], &child_path, dict, out)?;
    }
    Ok(())
}

fn emit_cursor_element(
    elem: &TautObject,
    cursor_path: &str,
    dict: &HashMap<String, String>,
    out: &mut String,
) -> Result<(), TautError> {
    let mut direct_keys: Vec<&String> = Vec::new();
    let mut section_keys: Vec<&String> = Vec::new();

    for (k, val) in elem {
        let child_path = format!("{}.{}", cursor_path, format_key(k));
        if let Some(sub_obj) = val.as_object() {
            if !sub_obj.is_empty() && !should_inline_compact_object(sub_obj, &child_path) {
                section_keys.push(k);
                continue;
            }
        } else if let Some(sub_arr) = val.as_array() {
            if is_object_array(sub_arr) {
                section_keys.push(k);
                continue;
            }
        }
        direct_keys.push(k);
    }

    for k in direct_keys {
        emit_kv_line(k, &elem[k], dict, out)?;
    }

    for k in section_keys {
        let child_path = format!("{}.{}", cursor_path, format_key(k));
        emit_section_value(&elem[k], &child_path, dict, out)?;
    }
    Ok(())
}

/// Serializes any valid TautValue into deterministic TAUT Canonical Form.
pub fn stringify(value: &TautValue, options: &StringifyOptions) -> Result<String, TautError> {
    let (string_to_id, entries) = if options.intern {
        select_interned_strings(value)?
    } else {
        (HashMap::new(), Vec::new())
    };

    let mut out = String::new();

    if let Some(ref meta) = options.meta {
        emit_envelope(meta, &mut out)?;
    }

    for (id, str_val) in entries {
        out.push('$');
        out.push_str(&id);
        out.push(' ');
        out.push_str(&quote_json_string(&str_val));
        out.push('\n');
    }

    match value {
        TautValue::Object(map) => {
            if map.is_empty() {
                out.push_str("@= {}\n");
            } else {
                emit_object_body(map, "", &string_to_id, &mut out)?;
            }
        }
        TautValue::Array(arr) => {
            if arr.is_empty() {
                out.push_str("@= []\n");
            } else if is_table_eligible(arr) {
                emit_table("@", arr, &string_to_id, &mut out)?;
            } else if is_object_array(arr) {
                if let Some(cols) = select_hybrid_table_columns(arr, 0) {
                    emit_hybrid_table("@", "[]", arr, &cols, &string_to_id, &mut out)?;
                } else {
                    for elem in arr {
                        out.push_str("@[]\n");
                        emit_cursor_element(
                            elem.as_object().unwrap(),
                            "[]",
                            &string_to_id,
                            &mut out,
                        )?;
                    }
                }
            } else {
                out.push_str("@= ");
                out.push_str(&format_scalar_value(value, &string_to_id)?);
                out.push('\n');
            }
        }
        TautValue::String(s) if can_use_multiline(s) => {
            out.push_str("@= ");
            out.push_str(&format_multiline(s));
        }
        _ => {
            out.push_str("@= ");
            out.push_str(&format_scalar_value(value, &string_to_id)?);
            out.push('\n');
        }
    }

    out.push_str("@.\n");
    Ok(out)
}

/// Formats any valid TAUT Core document into Canonical Form.
pub fn format(input: &str, options: &StringifyOptions) -> Result<String, TautError> {
    let val = parse_core(input)?;
    stringify(&val, options)
}
