use std::collections::HashMap;

use crate::parser::{parse_core, parse_with_recovery};
use crate::value::{
    ParseOptions, RecoveryResult, StreamRecord, StreamRecordKind, TautMeta, TautValue,
};

/// Heuristic-free deterministic truncation recovery for TAUT streams.
pub fn recover(input: &str, options: ParseOptions) -> RecoveryResult {
    parse_with_recovery(input, options)
}

/// Incremental line-oriented streaming parser for TAUT v1.1.
pub struct TautStreamParser {
    options: ParseOptions,
    retain_buffer: bool,
    full_buffer: String,
    pending_line: String,
    saw_eof: bool,
    current_section: Option<String>,
    current_table_header_line: Option<String>,
    table_headers: HashMap<String, String>,
    dict_block: String,
    in_body: bool,
    emitted_count: usize,
}

impl TautStreamParser {
    pub fn new(options: ParseOptions, retain_buffer: bool) -> Self {
        Self {
            options,
            retain_buffer,
            full_buffer: String::new(),
            pending_line: String::new(),
            saw_eof: false,
            current_section: None,
            current_table_header_line: None,
            table_headers: HashMap::new(),
            dict_block: String::new(),
            in_body: false,
            emitted_count: 0,
        }
    }

    pub fn record_count(&self) -> usize {
        self.emitted_count
    }

    pub fn is_complete(&self) -> bool {
        self.saw_eof
    }

    /// Appends a UTF-8 text chunk and returns any newly committed records.
    pub fn push(&mut self, chunk: &str) -> Vec<StreamRecord> {
        if self.retain_buffer {
            self.full_buffer.push_str(chunk);
        }

        let mut records = Vec::new();
        let combined = if self.pending_line.is_empty() {
            chunk.to_string()
        } else {
            let mut s = std::mem::take(&mut self.pending_line);
            s.push_str(chunk);
            s
        };

        let mut start = 0usize;
        for (idx, b) in combined.bytes().enumerate() {
            if b == b'\n' {
                let line = &combined[start..=idx];
                start = idx + 1;
                if let Some(rec) = self.process_incremental_line(line) {
                    records.push(rec);
                }
            }
        }

        if start < combined.len() {
            self.pending_line = combined[start..].to_string();
        }

        records
    }

    fn process_incremental_line(&mut self, raw_line: &str) -> Option<StreamRecord> {
        let trimmed = raw_line.trim();
        if trimmed.is_empty() {
            return None;
        }
        let first = trimmed.as_bytes()[0];

        if first == b'%' && !self.in_body {
            return None;
        }

        if first == b'$' && !self.in_body {
            self.dict_block.push_str(raw_line);
            return None;
        }

        if first == b'@' {
            self.in_body = true;
            if trimmed == "@." {
                self.saw_eof = true;
                self.current_section = None;
                self.current_table_header_line = None;
                return None;
            }
            if trimmed.starts_with("@=") {
                self.current_section = Some("@=".to_string());
                self.current_table_header_line = None;
                if !trimmed.ends_with('|') {
                    let mini = format!("{}{}@.\n", self.dict_block, raw_line);
                    if let Ok(val) = parse_core(&mini) {
                        self.emitted_count += 1;
                        return Some(StreamRecord {
                            section: Some("@=".to_string()),
                            kind: StreamRecordKind::Root,
                            key: None,
                            value: val,
                        });
                    }
                }
                return None;
            }
            if trimmed.ends_with("[+]") {
                let sec = if trimmed == "@[+]" {
                    "[]".to_string()
                } else {
                    trimmed[1..trimmed.len() - 3].to_string()
                };
                self.current_table_header_line = self.table_headers.get(&sec).cloned();
                self.current_section = Some(sec);
                return None;
            }
            if trimmed.ends_with("[.]") {
                let sec = if trimmed == "@[.]" {
                    "[]".to_string()
                } else {
                    trimmed[1..trimmed.len() - 3].to_string()
                };
                self.current_section = Some(sec);
                self.current_table_header_line = None;
                return None;
            }
            if let Some(last_bracket_idx) = trimmed.rfind('[') {
                if trimmed.ends_with(']')
                    && !trimmed.ends_with("[]")
                    && !trimmed.ends_with("[+]")
                    && !trimmed.ends_with("[.]")
                {
                    let sec = if last_bracket_idx == 1 {
                        "[]".to_string()
                    } else {
                        trimmed[1..last_bracket_idx].to_string()
                    };
                    self.table_headers.insert(sec.clone(), raw_line.to_string());
                    self.current_table_header_line = Some(raw_line.to_string());
                    self.current_section = Some(sec);
                    return None;
                }
            }
            self.current_table_header_line = None;
            self.current_section = Some(trimmed[1..].to_string());
            return None;
        }

        self.in_body = true;
        let header_line = self.current_table_header_line.as_ref()?;
        let mini_doc = format!("{}{}{}@.\n", self.dict_block, header_line, raw_line);
        let parsed = parse_core(&mini_doc).ok()?;
        let row_val = extract_first_row(parsed);
        self.emitted_count += 1;
        Some(StreamRecord {
            section: self.current_section.clone(),
            kind: StreamRecordKind::Row,
            key: None,
            value: row_val,
        })
    }

    pub fn snapshot(&self) -> RecoveryResult {
        if !self.retain_buffer {
            return RecoveryResult {
                value: None,
                meta: TautMeta::default(),
                truncated: !self.saw_eof,
                truncated_at: if self.saw_eof {
                    None
                } else {
                    Some(self.pending_line.len())
                },
                active_section: self.current_section.clone(),
                error: None,
            };
        }
        parse_with_recovery(&self.full_buffer, self.options)
    }

    pub fn finish(&mut self) -> RecoveryResult {
        if self.pending_line.trim() == "@." {
            self.saw_eof = true;
            self.pending_line.clear();
            self.current_section = None;
        }
        self.snapshot()
    }

    pub fn reset(&mut self) {
        self.full_buffer.clear();
        self.pending_line.clear();
        self.saw_eof = false;
        self.current_section = None;
        self.current_table_header_line = None;
        self.table_headers.clear();
        self.dict_block.clear();
        self.in_body = false;
        self.emitted_count = 0;
    }
}

fn extract_first_row(mut val: TautValue) -> TautValue {
    loop {
        match val {
            TautValue::Array(mut arr) if !arr.is_empty() => return arr.remove(0),
            TautValue::Object(mut map) if !map.is_empty() => {
                let first_key = map.keys().next().cloned().unwrap();
                val = map.remove(&first_key).unwrap();
            }
            other => return other,
        }
    }
}
