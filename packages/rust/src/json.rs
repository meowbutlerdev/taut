use std::collections::BTreeMap;

use crate::value::{TautBlobRef, TautValue};

/// Formats a string as an RFC 8259 JSON quoted string.
pub fn quote_json_string(s: &str) -> String {
    let mut out = String::with_capacity(s.len() + 2);
    out.push('"');
    for ch in s.chars() {
        match ch {
            '"' => out.push_str("\\\""),
            '\\' => out.push_str("\\\\"),
            '\u{08}' => out.push_str("\\b"),
            '\u{0C}' => out.push_str("\\f"),
            '\n' => out.push_str("\\n"),
            '\r' => out.push_str("\\r"),
            '\t' => out.push_str("\\t"),
            c if (c as u32) < 0x20 => {
                use std::fmt::Write;
                let _ = write!(out, "\\u{:04x}", c as u32);
            }
            c => out.push(c),
        }
    }
    out.push('"');
    out
}

/// Formats an f64 matching JavaScript/JSON canonical number representation.
pub fn format_js_number(n: f64) -> Result<String, String> {
    if !n.is_finite() {
        return Err(format!("Cannot serialize non-finite number: {n}"));
    }
    if n == 0.0 {
        return Ok("0".to_string());
    }
    // Check exact integer in safe f64 range
    if n.fract() == 0.0 && n.abs() < 1e21 {
        if n.abs() <= (i64::MAX as f64) {
            return Ok(format!("{}", n as i64));
        }
    }
    Ok(format!("{n}"))
}

/// Minimal zero-dependency RFC 8259 JSON parser for conformance tests and JSON bridges.
pub fn parse_json(input: &str) -> Result<TautValue, String> {
    let mut p = JsonParser {
        bytes: input.as_bytes(),
        pos: 0,
    };
    p.skip_ws();
    let val = p.parse_value()?;
    p.skip_ws();
    if p.pos < p.bytes.len() {
        return Err(format!("Trailing characters in JSON at byte {}", p.pos));
    }
    Ok(val)
}

/// Serializes a TautValue to compact JSON.
pub fn stringify_json(value: &TautValue) -> Result<String, String> {
    let mut out = String::new();
    write_json(value, &mut out, None, 0)?;
    Ok(out)
}

/// Serializes a TautValue to pretty-printed JSON.
pub fn stringify_json_pretty(value: &TautValue, indent: usize) -> Result<String, String> {
    let mut out = String::new();
    write_json(value, &mut out, Some(indent), 0)?;
    Ok(out)
}

fn write_json(
    value: &TautValue,
    out: &mut String,
    indent: Option<usize>,
    depth: usize,
) -> Result<(), String> {
    match value {
        TautValue::Null => out.push_str("null"),
        TautValue::Bool(b) => out.push_str(if *b { "true" } else { "false" }),
        TautValue::Number(n) => out.push_str(&format_js_number(*n)?),
        TautValue::String(s) => out.push_str(&quote_json_string(s)),
        TautValue::BlobRef(TautBlobRef { scheme, id, params }) => {
            let mut obj = BTreeMap::new();
            obj.insert("kind".to_string(), TautValue::String("blob_ref".to_string()));
            obj.insert("scheme".to_string(), TautValue::String(scheme.clone()));
            obj.insert("id".to_string(), TautValue::String(id.clone()));
            let mut pmap = BTreeMap::new();
            for (k, v) in params {
                pmap.insert(k.clone(), TautValue::String(v.clone()));
            }
            obj.insert("params".to_string(), TautValue::Object(pmap));
            write_json(&TautValue::Object(obj), out, indent, depth)?;
        }
        TautValue::Array(arr) => {
            if arr.is_empty() {
                out.push_str("[]");
                return Ok(());
            }
            out.push('[');
            for (i, item) in arr.iter().enumerate() {
                if i > 0 {
                    out.push(',');
                }
                if let Some(ind) = indent {
                    out.push('\n');
                    for _ in 0..((depth + 1) * ind) {
                        out.push(' ');
                    }
                }
                write_json(item, out, indent, depth + 1)?;
            }
            if let Some(ind) = indent {
                out.push('\n');
                for _ in 0..(depth * ind) {
                    out.push(' ');
                }
            }
            out.push(']');
        }
        TautValue::Object(map) => {
            if map.is_empty() {
                out.push_str("{}");
                return Ok(());
            }
            out.push('{');
            for (i, (k, v)) in map.iter().enumerate() {
                if i > 0 {
                    out.push(',');
                }
                if let Some(ind) = indent {
                    out.push('\n');
                    for _ in 0..((depth + 1) * ind) {
                        out.push(' ');
                    }
                }
                out.push_str(&quote_json_string(k));
                out.push(':');
                if indent.is_some() {
                    out.push(' ');
                }
                write_json(v, out, indent, depth + 1)?;
            }
            if let Some(ind) = indent {
                out.push('\n');
                for _ in 0..(depth * ind) {
                    out.push(' ');
                }
            }
            out.push('}');
        }
    }
    Ok(())
}

struct JsonParser<'a> {
    bytes: &'a [u8],
    pos: usize,
}

impl<'a> JsonParser<'a> {
    fn skip_ws(&mut self) {
        while self.pos < self.bytes.len() {
            match self.bytes[self.pos] {
                b' ' | b'\t' | b'\n' | b'\r' => self.pos += 1,
                _ => break,
            }
        }
    }

    fn peek(&self) -> Option<u8> {
        self.bytes.get(self.pos).copied()
    }

    fn parse_value(&mut self) -> Result<TautValue, String> {
        self.skip_ws();
        match self.peek() {
            Some(b'"') => self.parse_string().map(TautValue::String),
            Some(b'{') => self.parse_object(),
            Some(b'[') => self.parse_array(),
            Some(b't') => self.expect_literal(b"true", TautValue::Bool(true)),
            Some(b'f') => self.expect_literal(b"false", TautValue::Bool(false)),
            Some(b'n') => self.expect_literal(b"null", TautValue::Null),
            Some(b'-') | Some(b'0'..=b'9') => self.parse_number(),
            Some(b) => Err(format!(
                "Unexpected byte '{}' at byte {}",
                b as char, self.pos
            )),
            None => Err("Unexpected end of JSON input".to_string()),
        }
    }

    fn expect_literal(&mut self, lit: &[u8], val: TautValue) -> Result<TautValue, String> {
        if self.bytes[self.pos..].starts_with(lit) {
            self.pos += lit.len();
            Ok(val)
        } else {
            Err(format!("Invalid literal at byte {}", self.pos))
        }
    }

    fn parse_string(&mut self) -> Result<String, String> {
        if self.peek() != Some(b'"') {
            return Err(format!("Expected '\"' at byte {}", self.pos));
        }
        self.pos += 1;
        let mut out = String::new();
        while self.pos < self.bytes.len() {
            let b = self.bytes[self.pos];
            if b == b'"' {
                self.pos += 1;
                return Ok(out);
            }
            if b == b'\\' {
                self.pos += 1;
                if self.pos >= self.bytes.len() {
                    return Err("Unterminated escape in JSON string".to_string());
                }
                let esc = self.bytes[self.pos];
                self.pos += 1;
                match esc {
                    b'"' => out.push('"'),
                    b'\\' => out.push('\\'),
                    b'/' => out.push('/'),
                    b'b' => out.push('\u{08}'),
                    b'f' => out.push('\u{0C}'),
                    b'n' => out.push('\n'),
                    b'r' => out.push('\r'),
                    b't' => out.push('\t'),
                    b'u' => {
                        let code = self.parse_hex4()?;
                        if (0xD800..=0xDBFF).contains(&code) {
                            // High surrogate: expect \uXXXX low surrogate
                            if self.pos + 2 <= self.bytes.len()
                                && self.bytes[self.pos] == b'\\'
                                && self.bytes[self.pos + 1] == b'u'
                            {
                                self.pos += 2;
                                let low = self.parse_hex4()?;
                                if (0xDC00..=0xDFFF).contains(&low) {
                                    let combined = 0x10000
                                        + (((code as u32 - 0xD800) << 10) | (low as u32 - 0xDC00));
                                    if let Some(ch) = char::from_u32(combined) {
                                        out.push(ch);
                                    } else {
                                        return Err("Invalid Unicode surrogate pair".to_string());
                                    }
                                } else {
                                    return Err("Invalid low surrogate".to_string());
                                }
                            } else {
                                return Err("Unpaired high surrogate".to_string());
                            }
                        } else if let Some(ch) = char::from_u32(code as u32) {
                            out.push(ch);
                        } else {
                            return Err("Invalid Unicode code point".to_string());
                        }
                    }
                    _ => return Err(format!("Invalid escape '\\{}' in JSON", esc as char)),
                }
            } else if b < 0x20 {
                return Err(format!("Unescaped control char in JSON at byte {}", self.pos));
            } else {
                // Fast UTF-8 char read
                let s = std::str::from_utf8(&self.bytes[self.pos..])
                    .map_err(|_| "Invalid UTF-8 in JSON".to_string())?;
                let ch = s.chars().next().unwrap();
                out.push(ch);
                self.pos += ch.len_utf8();
            }
        }
        Err("Unterminated JSON string".to_string())
    }

    fn parse_hex4(&mut self) -> Result<u16, String> {
        if self.pos + 4 > self.bytes.len() {
            return Err("Incomplete \\uXXXX escape".to_string());
        }
        let slice = std::str::from_utf8(&self.bytes[self.pos..self.pos + 4])
            .map_err(|_| "Invalid hex escape".to_string())?;
        let val = u16::from_str_radix(slice, 16)
            .map_err(|_| format!("Invalid hex escape '{}'", slice))?;
        self.pos += 4;
        Ok(val)
    }

    fn parse_number(&mut self) -> Result<TautValue, String> {
        let start = self.pos;
        if self.peek() == Some(b'-') {
            self.pos += 1;
        }
        match self.peek() {
            Some(b'0') => self.pos += 1,
            Some(b'1'..=b'9') => {
                while matches!(self.peek(), Some(b'0'..=b'9')) {
                    self.pos += 1;
                }
            }
            _ => return Err(format!("Invalid JSON number at byte {}", start)),
        }
        if self.peek() == Some(b'.') {
            self.pos += 1;
            if !matches!(self.peek(), Some(b'0'..=b'9')) {
                return Err(format!("Invalid JSON fraction at byte {}", self.pos));
            }
            while matches!(self.peek(), Some(b'0'..=b'9')) {
                self.pos += 1;
            }
        }
        if matches!(self.peek(), Some(b'e') | Some(b'E')) {
            self.pos += 1;
            if matches!(self.peek(), Some(b'+') | Some(b'-')) {
                self.pos += 1;
            }
            if !matches!(self.peek(), Some(b'0'..=b'9')) {
                return Err(format!("Invalid JSON exponent at byte {}", self.pos));
            }
            while matches!(self.peek(), Some(b'0'..=b'9')) {
                self.pos += 1;
            }
        }
        let s = std::str::from_utf8(&self.bytes[start..self.pos]).unwrap();
        let n: f64 = s
            .parse()
            .map_err(|_| format!("Failed to parse JSON number '{}'", s))?;
        Ok(TautValue::number(n))
    }

    fn parse_array(&mut self) -> Result<TautValue, String> {
        self.pos += 1; // '['
        let mut items = Vec::new();
        self.skip_ws();
        if self.peek() == Some(b']') {
            self.pos += 1;
            return Ok(TautValue::Array(items));
        }
        loop {
            items.push(self.parse_value()?);
            self.skip_ws();
            match self.peek() {
                Some(b',') => self.pos += 1,
                Some(b']') => {
                    self.pos += 1;
                    return Ok(TautValue::Array(items));
                }
                _ => return Err(format!("Expected ',' or ']' at byte {}", self.pos)),
            }
        }
    }

    fn parse_object(&mut self) -> Result<TautValue, String> {
        self.pos += 1; // '{'
        let mut map = BTreeMap::new();
        self.skip_ws();
        if self.peek() == Some(b'}') {
            self.pos += 1;
            return Ok(TautValue::Object(map));
        }
        loop {
            self.skip_ws();
            let key = self.parse_string()?;
            self.skip_ws();
            if self.peek() != Some(b':') {
                return Err(format!("Expected ':' at byte {}", self.pos));
            }
            self.pos += 1;
            let val = self.parse_value()?;
            map.insert(key, val);
            self.skip_ws();
            match self.peek() {
                Some(b',') => self.pos += 1,
                Some(b'}') => {
                    self.pos += 1;
                    return Ok(TautValue::Object(map));
                }
                _ => return Err(format!("Expected ',' or '}}' at byte {}", self.pos)),
            }
        }
    }
}
