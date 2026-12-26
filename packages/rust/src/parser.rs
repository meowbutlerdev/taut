use std::collections::{BTreeMap, HashMap, HashSet};

use crate::error::{TautError, TautErrorCode};
use crate::value::{
    ParseOptions, ParseResult, RecoveryResult, TautArray, TautBlobRef, TautColumnDef, TautMeta,
    TautObject, TautTypeCode, TautValue,
};

#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct PathSegment {
    pub key: String,
    pub cursor: bool,
}

#[derive(Debug, Clone)]
pub(crate) enum TableCell {
    Absent,
    Value(TautValue),
}

#[derive(Debug, Clone)]
pub(crate) enum PatchOp {
    SetKv {
        path: Vec<PathSegment>,
        key: String,
        value: TautValue,
    },
    DelKey {
        path: Vec<PathSegment>,
        key: String,
    },
    DelSection {
        path: Vec<PathSegment>,
    },
    UpsertRow {
        path: Vec<PathSegment>,
        columns: Vec<TautColumnDef>,
        cells: Vec<TableCell>,
    },
    DelRow {
        path: Vec<PathSegment>,
        pk_columns: Vec<String>,
        pk_values: Vec<TautValue>,
    },
}

pub(crate) struct InternalParseOutput {
    pub value: Option<TautValue>,
    pub meta: TautMeta,
    pub truncated: bool,
    pub truncated_at: Option<usize>,
    pub active_section: Option<String>,
    pub warnings: Vec<String>,
    pub error: Option<TautError>,
    pub patch_ops: Vec<PatchOp>,
}

#[derive(Debug, Clone)]
enum SectionMode {
    RootBlock,
    ObjectPath(Vec<PathSegment>),
    RootArrayExt,
    Table {
        path: Vec<PathSegment>,
        is_root: bool,
        columns: Vec<TautColumnDef>,
    },
    RootValueDone,
}

pub fn parse(input: &str, options: ParseOptions) -> Result<ParseResult, TautError> {
    let out = internal_parse(input, options.core_only, false);
    if let Some(err) = out.error {
        return Err(err);
    }
    Ok(ParseResult {
        data: out.value.unwrap_or_else(|| TautValue::Object(BTreeMap::new())),
        meta: out.meta,
        truncated: out.truncated,
        warnings: out.warnings,
    })
}

pub fn parse_core(input: &str) -> Result<TautValue, TautError> {
    let res = parse(input, ParseOptions { core_only: true })?;
    Ok(res.data)
}

pub fn parse_with_recovery(input: &str, options: ParseOptions) -> RecoveryResult {
    let out = internal_parse(input, options.core_only, true);
    RecoveryResult {
        value: out.value,
        meta: out.meta,
        truncated: out.truncated,
        truncated_at: out.truncated_at,
        active_section: out.active_section,
        error: out.error,
    }
}

pub(crate) fn internal_parse(
    input: &str,
    core_only: bool,
    recovery_mode: bool,
) -> InternalParseOutput {
    let mut parser = Parser::new(input, core_only, recovery_mode);
    parser.run()
}

const MAX_NESTING_DEPTH: usize = 128;

struct Parser<'a> {
    input: &'a str,
    bytes: &'a [u8],
    pos: usize,
    line: usize,
    col: usize,
    inline_depth: usize,
    core_only: bool,
    recovery_mode: bool,

    meta: TautMeta,
    dict: HashMap<String, String>,
    in_dict_or_body: bool,
    in_body: bool,
    saw_eof: bool,
    root: Option<TautValue>,
    section_mode: SectionMode,
    active_section: Option<String>,
    table_registry: HashMap<String, Vec<TautColumnDef>>,
    warnings: Vec<String>,
    patch_ops: Vec<PatchOp>,
}

impl<'a> Parser<'a> {
    fn new(input: &'a str, core_only: bool, recovery_mode: bool) -> Self {
        Self {
            input,
            bytes: input.as_bytes(),
            pos: 0,
            line: 1,
            col: 1,
            inline_depth: 0,
            core_only,
            recovery_mode,
            meta: TautMeta::default(),
            dict: HashMap::new(),
            in_dict_or_body: false,
            in_body: false,
            saw_eof: false,
            root: None,
            section_mode: SectionMode::RootBlock,
            active_section: None,
            table_registry: HashMap::new(),
            warnings: Vec::new(),
            patch_ops: Vec::new(),
        }
    }

    fn is_patch_mode(&self) -> bool {
        self.meta.mode.as_deref() == Some("patch")
    }

    fn peek(&self) -> Option<u8> {
        self.bytes.get(self.pos).copied()
    }

    fn peek_at(&self, delta: usize) -> Option<u8> {
        self.bytes.get(self.pos + delta).copied()
    }

    fn advance_byte(&mut self) -> Option<u8> {
        let b = *self.bytes.get(self.pos)?;
        self.pos += 1;
        if b == b'\n' {
            self.line += 1;
            self.col = 1;
        } else {
            self.col += 1;
        }
        Some(b)
    }

    fn skip_hws(&mut self) -> usize {
        let mut count = 0;
        while matches!(self.peek(), Some(b' ') | Some(b'\t')) {
            self.advance_byte();
            count += 1;
        }
        count
    }

    fn at_eol_or_eof(&self) -> bool {
        matches!(self.peek(), None | Some(b'\n') | Some(b'\r'))
    }

    fn consume_eol_or_eof(&mut self) -> Result<bool, TautError> {
        match self.peek() {
            None => Ok(false),
            Some(b'\n') => {
                self.advance_byte();
                Ok(true)
            }
            Some(b'\r') => {
                self.advance_byte();
                if self.peek() == Some(b'\n') {
                    self.advance_byte();
                }
                Ok(true)
            }
            Some(b) => Err(self.err(
                TautErrorCode::UnexpectedToken,
                format!("Unexpected trailing character '{}'", b as char),
            )),
        }
    }

    fn err(&self, code: TautErrorCode, msg: impl Into<String>) -> TautError {
        TautError::new(code, msg, self.pos, self.line, self.col)
    }

    fn err_at(
        &self,
        code: TautErrorCode,
        msg: impl Into<String>,
        offset: usize,
        line: usize,
        col: usize,
    ) -> TautError {
        TautError::new(code, msg, offset, line, col)
    }

    fn line_has_newline_ahead(&self, from: usize) -> bool {
        self.bytes[from..].iter().any(|&b| b == b'\n' || b == b'\r')
    }

    fn is_truncation_candidate(&self, line_start: usize, err: &TautError) -> bool {
        if !self.recovery_mode {
            return false;
        }
        if err.code == TautErrorCode::EmptyMultiline {
            if self.line_has_newline_ahead(self.pos) {
                return false;
            }
        } else if self.line_has_newline_ahead(line_start) {
            return false;
        }
        matches!(
            err.code,
            TautErrorCode::UnterminatedString
                | TautErrorCode::UnclosedContainer
                | TautErrorCode::UnexpectedToken
                | TautErrorCode::TableCellCountMismatch
                | TautErrorCode::InvalidNumber
                | TautErrorCode::InvalidEscape
                | TautErrorCode::EmptyMultiline
                | TautErrorCode::InvalidTableHeader
                | TautErrorCode::InvalidPath
                | TautErrorCode::InvalidHashId
                | TautErrorCode::InvalidBlobRef
        )
    }

    fn run(&mut self) -> InternalParseOutput {
        loop {
            let line_start = self.pos;
            let _line_num = self.line;
            self.skip_hws();

            let Some(b) = self.peek() else {
                break;
            };

            if b == b'\n' || b == b'\r' {
                let _ = self.consume_eol_or_eof();
                continue;
            }

            if b == b'#' || (b == b'/' && matches!(self.peek_at(1), Some(b'/') | Some(b'*'))) {
                let err = self.err(
                    TautErrorCode::CommentsForbidden,
                    "Comments are forbidden in TAUT",
                );
                return self.finish_error(err);
            }

            let step_res = self.parse_line(b, line_start);
            match step_res {
                Ok(true) => {
                    // Hit @. EOF sentinel
                    break;
                }
                Ok(false) => {}
                Err(err) => {
                    if self.is_truncation_candidate(line_start, &err) {
                        return self.finish_truncated(line_start);
                    }
                    return self.finish_error(err);
                }
            }
        }

        if !self.saw_eof {
            if self.recovery_mode {
                return self.finish_truncated(self.pos);
            }
            let err = self.err(
                TautErrorCode::MissingEofSentinel,
                "Missing required '@.' EOF sentinel",
            );
            return self.finish_error(err);
        }

        // Check for trailing non-whitespace content after @.
        self.skip_hws();
        if matches!(self.peek(), Some(b'\n') | Some(b'\r')) {
            let _ = self.consume_eol_or_eof();
        }
        while matches!(self.peek(), Some(b' ') | Some(b'\t') | Some(b'\n') | Some(b'\r')) {
            self.advance_byte();
        }
        if self.peek().is_some() {
            let err = self.err(
                TautErrorCode::TrailingContentAfterEof,
                "Unexpected content after '@.' EOF sentinel",
            );
            return self.finish_error(err);
        }

        // Verify %count envelope warnings if present
        self.check_count_meta();

        let final_value = self
            .root
            .take()
            .unwrap_or_else(|| TautValue::Object(BTreeMap::new()));

        InternalParseOutput {
            value: Some(final_value),
            meta: std::mem::take(&mut self.meta),
            truncated: false,
            truncated_at: None,
            active_section: None,
            warnings: std::mem::take(&mut self.warnings),
            error: None,
            patch_ops: std::mem::take(&mut self.patch_ops),
        }
    }

    fn finish_truncated(&mut self, truncated_at: usize) -> InternalParseOutput {
        let val = self.root.take();
        InternalParseOutput {
            value: val,
            meta: std::mem::take(&mut self.meta),
            truncated: true,
            truncated_at: Some(truncated_at),
            active_section: self.active_section.clone(),
            warnings: std::mem::take(&mut self.warnings),
            error: None,
            patch_ops: std::mem::take(&mut self.patch_ops),
        }
    }

    fn finish_error(&mut self, err: TautError) -> InternalParseOutput {
        InternalParseOutput {
            value: None,
            meta: std::mem::take(&mut self.meta),
            truncated: false,
            truncated_at: None,
            active_section: self.active_section.clone(),
            warnings: std::mem::take(&mut self.warnings),
            error: Some(err),
            patch_ops: Vec::new(),
        }
    }

    fn check_count_meta(&mut self) {
        let Some(counts) = self.meta.count.clone() else {
            return;
        };
        let Some(ref root) = self.root else {
            return;
        };
        for (path_str, expected_count) in counts {
            let mut cur: Option<&TautValue> = Some(root);
            for seg in path_str.split('.') {
                cur = match cur {
                    Some(TautValue::Object(map)) => map.get(seg),
                    _ => None,
                };
            }
            if let Some(TautValue::Array(arr)) = cur {
                if arr.len() as f64 != expected_count {
                    self.warnings.push(format!(
                        "%count mismatch for '{}': expected {}, got {}",
                        path_str,
                        expected_count,
                        arr.len()
                    ));
                }
            }
        }
    }

    /// Returns Ok(true) if `@.` EOF sentinel was parsed, Ok(false) otherwise.
    fn parse_line(&mut self, first: u8, line_start: usize) -> Result<bool, TautError> {
        match first {
            b'%' => {
                if self.core_only {
                    return Err(self.err(
                        TautErrorCode::Layer2InCoreMode,
                        "Envelope directives (%) are not allowed in Layer 1 Core mode",
                    ));
                }
                if self.in_dict_or_body || self.in_body {
                    return Err(self.err(
                        TautErrorCode::EnvelopeOutOfOrder,
                        "Envelope directives (%) must appear before dictionary and body",
                    ));
                }
                self.parse_envelope_line()?;
                Ok(false)
            }
            b'$' => {
                if let SectionMode::Table {
                    path,
                    is_root,
                    columns,
                } = self.section_mode.clone()
                {
                    self.in_dict_or_body = true;
                    self.in_body = true;
                    self.parse_table_body_line(&path, is_root, &columns, line_start)?;
                    return Ok(false);
                }
                if self.in_body {
                    return Err(self.err(
                        TautErrorCode::DictAfterBody,
                        "Dictionary entries ($hash) must appear before document body",
                    ));
                }
                self.in_dict_or_body = true;
                self.parse_dict_line()?;
                Ok(false)
            }
            b'@' => {
                self.in_dict_or_body = true;
                self.in_body = true;
                self.parse_at_directive()
            }
            _ => {
                self.in_dict_or_body = true;
                self.in_body = true;
                if matches!(self.section_mode, SectionMode::RootValueDone) {
                    return Err(self.err(
                        TautErrorCode::UnexpectedToken,
                        "Unexpected content after '@=' root value",
                    ));
                }
                let mode = self.section_mode.clone();
                match mode {
                    SectionMode::Table {
                        path,
                        is_root,
                        columns,
                    } => {
                        self.parse_table_body_line(&path, is_root, &columns, line_start)?;
                    }
                    SectionMode::RootBlock => {
                        self.parse_kv_or_patch_line(&[], false)?;
                    }
                    SectionMode::ObjectPath(path) => {
                        self.parse_kv_or_patch_line(&path, false)?;
                    }
                    SectionMode::RootArrayExt => {
                        self.parse_kv_or_patch_line(&[], true)?;
                    }
                    SectionMode::RootValueDone => unreachable!(),
                }
                Ok(false)
            }
        }
    }

    fn parse_envelope_line(&mut self) -> Result<(), TautError> {
        self.advance_byte(); // '%'
        let key = self.parse_bare_key()?;
        if self.skip_hws() == 0 {
            return Err(self.err(
                TautErrorCode::UnexpectedToken,
                "Expected whitespace after envelope directive key",
            ));
        }

        if key == "count" {
            let path = self.parse_count_path()?;
            if self.peek() != Some(b'=') {
                return Err(self.err(
                    TautErrorCode::UnexpectedToken,
                    "Expected '=' in %count directive",
                ));
            }
            self.advance_byte();
            let num = self.parse_number()?;
            let TautValue::Number(n) = num else {
                unreachable!()
            };
            if n < 0.0 || n.fract() != 0.0 {
                return Err(self.err(
                    TautErrorCode::InvalidNumber,
                    "%count value must be a non-negative integer",
                ));
            }
            self.meta
                .count
                .get_or_insert_with(BTreeMap::new)
                .insert(path, n);
        } else {
            let val = self.parse_inline_value(false)?;
            match key.as_str() {
                "v" => {
                    if let TautValue::Number(n) = val {
                        self.meta.v = Some(n);
                    } else {
                        return Err(self.err(
                            TautErrorCode::InvalidNumber,
                            "%v directive requires a numeric version",
                        ));
                    }
                }
                "mode" => {
                    if let TautValue::String(s) = val {
                        if s != "full" && s != "patch" {
                            return Err(self.err(
                                TautErrorCode::UnexpectedToken,
                                format!("Invalid %mode value '{}'", s),
                            ));
                        }
                        self.meta.mode = Some(s);
                    } else {
                        return Err(self.err(
                            TautErrorCode::UnexpectedToken,
                            "%mode directive requires 'full' or 'patch'",
                        ));
                    }
                }
                "schema" => {
                    if let TautValue::String(s) = val {
                        self.meta.schema = Some(s);
                    } else {
                        self.meta.extra.insert(key, val);
                    }
                }
                "src" => {
                    if let TautValue::String(s) = val {
                        self.meta.src = Some(s);
                    } else {
                        self.meta.extra.insert(key, val);
                    }
                }
                _ => {
                    self.meta.extra.insert(key, val);
                }
            }
        }

        self.skip_hws();
        self.consume_eol_or_eof()?;
        Ok(())
    }

    fn parse_count_path(&mut self) -> Result<String, TautError> {
        let start = self.pos;
        while let Some(b) = self.peek() {
            if b.is_ascii_alphanumeric() || matches!(b, b'_' | b'-' | b'.') {
                self.advance_byte();
            } else {
                break;
            }
        }
        if self.pos == start {
            return Err(self.err(TautErrorCode::InvalidPath, "Empty path in %count directive"));
        }
        Ok(self.input[start..self.pos].to_string())
    }

    fn parse_dict_line(&mut self) -> Result<(), TautError> {
        let hash_start = self.pos;
        let hash_line = self.line;
        let hash_col = self.col;
        self.advance_byte(); // '$'
        let id = self.parse_hash_id()?;
        if self.skip_hws() == 0 {
            return Err(self.err(
                TautErrorCode::UnexpectedToken,
                "Expected whitespace after dictionary alias ID",
            ));
        }
        if self.peek() != Some(b'"') {
            return Err(self.err(
                TautErrorCode::UnexpectedToken,
                "Dictionary entry value must be a quoted string",
            ));
        }
        let val = self.parse_quoted_string()?;
        self.skip_hws();
        self.consume_eol_or_eof()?;

        if self.dict.contains_key(&id) {
            return Err(self.err_at(
                TautErrorCode::DuplicateAlias,
                format!("Duplicate dictionary alias '${}'", id),
                hash_start,
                hash_line,
                hash_col,
            ));
        }
        self.dict.insert(id, val);
        Ok(())
    }

    fn parse_at_directive(&mut self) -> Result<bool, TautError> {
        self.advance_byte(); // '@'
        let Some(next) = self.peek() else {
            return Err(self.err(TautErrorCode::UnexpectedToken, "Unexpected end after '@'"));
        };

        // @. EOF sentinel
        if next == b'.' {
            self.advance_byte();
            self.skip_hws();
            if !self.at_eol_or_eof() {
                return Err(self.err(
                    TautErrorCode::TrailingContentAfterEof,
                    "Unexpected characters after '@.' EOF sentinel",
                ));
            }
            self.saw_eof = true;
            return Ok(true);
        }

        // @= root value
        if next == b'=' {
            if self.root.is_some() {
                return Err(self.err(
                    TautErrorCode::PathConflict,
                    "Cannot use '@=' root value after root keys or sections",
                ));
            }
            self.advance_byte();
            if self.skip_hws() == 0 {
                return Err(self.err(
                    TautErrorCode::UnexpectedToken,
                    "Expected whitespace after '@='",
                ));
            }
            let val = if self.peek() == Some(b'|') {
                let (v, _) = self.parse_multiline()?;
                v
            } else {
                let v = self.parse_inline_value(false)?;
                self.skip_hws();
                self.consume_eol_or_eof()?;
                v
            };
            self.root = Some(val);
            self.section_mode = SectionMode::RootValueDone;
            self.active_section = Some("@=".to_string());
            return Ok(false);
        }

        // Root array directives: @[cols], @[], @[+], @[.], @[].sub...
        if next == b'[' {
            self.parse_root_bracket_section()?;
            return Ok(false);
        }

        // Path section: @a.b, @a.b[cols], @a.b[+], @a.b[.], @a.b[], @a.b ~
        self.parse_path_section()?;
        Ok(false)
    }

    fn parse_root_bracket_section(&mut self) -> Result<(), TautError> {
        // Ensure root is Array
        match &self.root {
            None => self.root = Some(TautValue::Array(Vec::new())),
            Some(TautValue::Array(_)) => {}
            Some(_) => {
                return Err(self.err(
                    TautErrorCode::PathConflict,
                    "Root array directive conflicts with existing non-array root",
                ));
            }
        }

        if self.peek_at(1) == Some(b']') {
            // @[] or @[].path...
            self.advance_byte(); // '['
            self.advance_byte(); // ']'
            if self.peek() == Some(b'.') {
                // @[].sub... -> operate on last element of root array
                self.advance_byte(); // '.'
                let mut rest_path = self.parse_path_segments()?;
                // Mark as root-array-based path by using a sentinel or handling directly
                self.handle_root_array_nested_section(&mut rest_path)?;
                return Ok(());
            }
            self.skip_hws();
            self.consume_eol_or_eof()?;
            if let Some(TautValue::Array(arr)) = &mut self.root {
                arr.push(TautValue::Object(BTreeMap::new()));
            }
            self.section_mode = SectionMode::RootArrayExt;
            self.active_section = Some("[]".to_string());
            return Ok(());
        }

        if self.peek_at(1) == Some(b'+') && self.peek_at(2) == Some(b']') {
            self.advance_byte(); // '['
            self.advance_byte(); // '+'
            self.advance_byte(); // ']'
            self.skip_hws();
            self.consume_eol_or_eof()?;
            let cols = self
                .table_registry
                .get("[]")
                .cloned()
                .ok_or_else(|| {
                    self.err(
                        TautErrorCode::InvalidTableHeader,
                        "Cannot resume root table '@[+]' before declaring '@[cols]'",
                    )
                })?;
            self.section_mode = SectionMode::Table {
                path: Vec::new(),
                is_root: true,
                columns: cols,
            };
            self.active_section = Some("[]".to_string());
            return Ok(());
        }

        if self.peek_at(1) == Some(b'.') && self.peek_at(2) == Some(b']') {
            self.advance_byte(); // '['
            self.advance_byte(); // '.'
            self.advance_byte(); // ']'
            self.skip_hws();
            self.consume_eol_or_eof()?;
            let ok = matches!(
                &self.root,
                Some(TautValue::Array(arr)) if matches!(arr.last(), Some(TautValue::Object(_)))
            );
            if !ok {
                return Err(self.err(
                    TautErrorCode::EmptyCursorTarget,
                    "Tail sub-section '@[.]' requires an existing root array object element",
                ));
            }
            self.section_mode = SectionMode::RootArrayExt;
            self.active_section = Some("[]".to_string());
            return Ok(());
        }

        // Root table header @[cols]
        let cols = self.parse_table_header()?;
        self.skip_hws();
        self.consume_eol_or_eof()?;
        self.table_registry.insert("[]".to_string(), cols.clone());
        self.section_mode = SectionMode::Table {
            path: Vec::new(),
            is_root: true,
            columns: cols,
        };
        self.active_section = Some("[]".to_string());
        Ok(())
    }

    fn handle_root_array_nested_section(
        &mut self,
        rest_path: &mut Vec<PathSegment>,
    ) -> Result<(), TautError> {
        // Prepend a synthetic empty-key cursor segment representing root array's last element
        let mut full_path = Vec::with_capacity(rest_path.len() + 1);
        full_path.push(PathSegment {
            key: String::new(),
            cursor: true,
        });
        full_path.append(rest_path);
        self.finish_path_section_tail(full_path)
    }

    fn parse_path_section(&mut self) -> Result<(), TautError> {
        if self.root.is_none() {
            self.root = Some(TautValue::Object(BTreeMap::new()));
        } else if !matches!(self.root, Some(TautValue::Object(_))) {
            return Err(self.err(
                TautErrorCode::PathConflict,
                "Path section conflicts with non-object root",
            ));
        }

        let path = self.parse_path_segments()?;
        self.finish_path_section_tail(path)
    }

    fn finish_path_section_tail(&mut self, mut path: Vec<PathSegment>) -> Result<(), TautError> {
        let path_str = format_path_display(&path);

        // Check if path ended with a cursor segment `a.b[]`
        let ended_with_cursor = path.last().map(|s| s.cursor).unwrap_or(false);

        if self.peek() == Some(b'[') {
            if ended_with_cursor {
                return Err(self.err(
                    TautErrorCode::InvalidPath,
                    "Unexpected '[' immediately after '[]' cursor segment",
                ));
            }
            // Could be [+], [.], or [cols]
            if self.peek_at(1) == Some(b'+') && self.peek_at(2) == Some(b']') {
                self.advance_byte();
                self.advance_byte();
                self.advance_byte();
                self.skip_hws();
                self.consume_eol_or_eof()?;
                let cols = self
                    .table_registry
                    .get(&path_str)
                    .cloned()
                    .ok_or_else(|| {
                        self.err(
                            TautErrorCode::InvalidTableHeader,
                            format!(
                                "Cannot resume table '@{}[+]' before declaring its header",
                                path_str
                            ),
                        )
                    })?;
                self.section_mode = SectionMode::Table {
                    path,
                    is_root: false,
                    columns: cols,
                };
                self.active_section = Some(path_str);
                return Ok(());
            }

            if self.peek_at(1) == Some(b'.') && self.peek_at(2) == Some(b']') {
                self.advance_byte();
                self.advance_byte();
                self.advance_byte();
                self.skip_hws();
                self.consume_eol_or_eof()?;
                if let Some(last) = path.last_mut() {
                    last.cursor = true;
                }
                // Verify target last element exists and is object
                self.resolve_object_mut(&path, false)?;
                self.section_mode = SectionMode::ObjectPath(path);
                self.active_section = Some(path_str);
                return Ok(());
            }

            // Table header [cols]
            let cols = self.parse_table_header()?;
            self.skip_hws();
            self.consume_eol_or_eof()?;
            if !self.is_patch_mode() {
                self.ensure_array_at_path(&path)?;
            }
            self.table_registry.insert(path_str.clone(), cols.clone());
            self.section_mode = SectionMode::Table {
                path,
                is_root: false,
                columns: cols,
            };
            self.active_section = Some(path_str);
            return Ok(());
        }

        // Check for Layer 2 patch section delete: `@path ~`
        let hws = self.skip_hws();
        if self.peek() == Some(b'~') {
            if hws == 0 {
                return Err(self.err(
                    TautErrorCode::UnexpectedToken,
                    "Expected whitespace before '~' in patch section delete",
                ));
            }
            if self.core_only {
                return Err(self.err(
                    TautErrorCode::Layer2InCoreMode,
                    "Patch deletion (@path ~) is not allowed in Layer 1 Core mode",
                ));
            }
            if !self.is_patch_mode() {
                return Err(self.err(
                    TautErrorCode::PatchOpInFullMode,
                    "Patch deletion (@path ~) requires '%mode patch'",
                ));
            }
            self.advance_byte(); // '~'
            self.skip_hws();
            self.consume_eol_or_eof()?;
            self.patch_ops.push(PatchOp::DelSection { path });
            self.section_mode = SectionMode::RootBlock;
            self.active_section = Some(path_str);
            return Ok(());
        }

        self.consume_eol_or_eof()?;

        if ended_with_cursor {
            // Push a new empty object into the array at `path`
            if !self.is_patch_mode() {
                let mut arr_path = path.clone();
                if let Some(last) = arr_path.last_mut() {
                    last.cursor = false;
                }
                let arr = self.ensure_array_at_path(&arr_path)?;
                arr.push(TautValue::Object(BTreeMap::new()));
            }
            self.section_mode = SectionMode::ObjectPath(path);
            self.active_section = Some(path_str);
            return Ok(());
        }

        // Plain object section @a.b
        if !self.is_patch_mode() {
            self.resolve_object_mut(&path, true)?;
        }
        self.section_mode = SectionMode::ObjectPath(path);
        self.active_section = Some(path_str);
        Ok(())
    }

    fn parse_path_segments(&mut self) -> Result<Vec<PathSegment>, TautError> {
        let mut segments = Vec::new();
        loop {
            let key = self.parse_key()?;
            let mut cursor = false;
            if self.peek() == Some(b'[') && self.peek_at(1) == Some(b']') {
                self.advance_byte();
                self.advance_byte();
                cursor = true;
            }
            segments.push(PathSegment { key, cursor });
            if self.peek() == Some(b'.') {
                self.advance_byte();
                continue;
            }
            break;
        }
        if segments.is_empty() {
            return Err(self.err(TautErrorCode::InvalidPath, "Empty section path"));
        }
        Ok(segments)
    }

    fn parse_table_header(&mut self) -> Result<Vec<TautColumnDef>, TautError> {
        if self.peek() != Some(b'[') {
            return Err(self.err(
                TautErrorCode::InvalidTableHeader,
                "Expected '[' to start table header",
            ));
        }
        self.advance_byte(); // '['
        self.skip_hws();
        if self.peek() == Some(b']') {
            return Err(self.err(
                TautErrorCode::InvalidTableHeader,
                "Table header must define at least one column",
            ));
        }

        let mut cols = Vec::new();
        let mut seen = HashSet::new();

        loop {
            let col_start = self.pos;
            let col_line = self.line;
            let col_col = self.col;
            let name = self.parse_key()?;
            if !seen.insert(name.clone()) {
                return Err(self.err_at(
                    TautErrorCode::DuplicateColumn,
                    format!("Duplicate table column '{}'", name),
                    col_start,
                    col_line,
                    col_col,
                ));
            }
            let mut is_primary_key = false;
            if self.peek() == Some(b'!') {
                self.advance_byte();
                is_primary_key = true;
            }
            let mut type_code = None;
            let mut nullable = false;
            if self.peek() == Some(b':') {
                self.advance_byte();
                let tc = match self.peek() {
                    Some(b'i') => TautTypeCode::Int,
                    Some(b'n') => TautTypeCode::Number,
                    Some(b's') => TautTypeCode::String,
                    Some(b'b') => TautTypeCode::Bool,
                    Some(b'a') => TautTypeCode::Array,
                    Some(b'o') => TautTypeCode::Object,
                    _ => {
                        return Err(self.err(
                            TautErrorCode::InvalidTableHeader,
                            "Invalid column type hint code",
                        ));
                    }
                };
                self.advance_byte();
                type_code = Some(tc);
                if self.peek() == Some(b'?') {
                    self.advance_byte();
                    nullable = true;
                }
            }
            cols.push(TautColumnDef {
                name,
                is_primary_key,
                type_code,
                nullable,
            });

            let hws = self.skip_hws();
            if self.peek() == Some(b']') {
                self.advance_byte();
                break;
            }
            if hws == 0 {
                return Err(self.err(
                    TautErrorCode::InvalidTableHeader,
                    "Expected whitespace or ']' in table header",
                ));
            }
        }

        Ok(cols)
    }

    fn parse_table_body_line(
        &mut self,
        path: &[PathSegment],
        is_root: bool,
        columns: &[TautColumnDef],
        _line_start: usize,
    ) -> Result<(), TautError> {
        // Check for Layer 2 patch delete row: ~pk (with no space between ~ and pk)
        if self.peek() == Some(b'~') && !matches!(self.peek_at(1), None | Some(b' ') | Some(b'\t') | Some(b'\n') | Some(b'\r')) {
            if self.core_only {
                return Err(self.err(
                    TautErrorCode::Layer2InCoreMode,
                    "Patch row deletion (~pk) is not allowed in Layer 1 Core mode",
                ));
            }
            if !self.is_patch_mode() {
                return Err(self.err(
                    TautErrorCode::PatchOpInFullMode,
                    "Patch row deletion (~pk) requires '%mode patch'",
                ));
            }
            self.advance_byte(); // '~'
            let pk_cols: Vec<String> = columns
                .iter()
                .filter(|c| c.is_primary_key)
                .map(|c| c.name.clone())
                .collect();
            if pk_cols.is_empty() {
                return Err(self.err(
                    TautErrorCode::InvalidPatchTarget,
                    "Patch row deletion requires at least one primary key (!) column",
                ));
            }
            let mut pk_values = Vec::new();
            loop {
                pk_values.push(self.parse_inline_value(false)?);
                self.skip_hws();
                if self.at_eol_or_eof() {
                    break;
                }
            }
            self.consume_eol_or_eof()?;
            if pk_values.len() != pk_cols.len() {
                return Err(self.err(
                    TautErrorCode::TableCellCountMismatch,
                    format!(
                        "Patch delete row expected {} PK value(s), got {}",
                        pk_cols.len(),
                        pk_values.len()
                    ),
                ));
            }
            self.patch_ops.push(PatchOp::DelRow {
                path: path.to_vec(),
                pk_columns: pk_cols,
                pk_values,
            });
            return Ok(());
        }

        // Parse normal table row
        let row_offset = self.pos;
        let row_line = self.line;
        let row_col = self.col;
        let mut cells = Vec::with_capacity(columns.len());

        loop {
            let cell = if self.peek() == Some(b'~')
                && matches!(self.peek_at(1), None | Some(b' ') | Some(b'\t') | Some(b'\n') | Some(b'\r'))
            {
                self.advance_byte();
                TableCell::Absent
            } else {
                TableCell::Value(self.parse_inline_value(false)?)
            };
            cells.push(cell);

            let hws = self.skip_hws();
            if self.at_eol_or_eof() {
                break;
            }
            if hws == 0 {
                return Err(self.err(
                    TautErrorCode::UnexpectedToken,
                    "Expected whitespace between table cells",
                ));
            }
        }
        self.consume_eol_or_eof()?;

        if cells.len() != columns.len() {
            return Err(self.err_at(
                TautErrorCode::TableCellCountMismatch,
                format!(
                    "Table row has {} cell(s), expected {}",
                    cells.len(),
                    columns.len()
                ),
                row_offset,
                row_line,
                row_col,
            ));
        }

        // Validate column type hints
        for (col_def, cell) in columns.iter().zip(cells.iter()) {
            if let TableCell::Value(val) = cell {
                if let Some(tc) = col_def.type_code {
                    validate_type_hint(val, tc, col_def.nullable).map_err(|msg| {
                        self.err_at(
                            TautErrorCode::TypeHintMismatch,
                            format!("Column '{}': {}", col_def.name, msg),
                            row_offset,
                            row_line,
                            row_col,
                        )
                    })?;
                }
            }
        }

        if self.is_patch_mode() {
            self.patch_ops.push(PatchOp::UpsertRow {
                path: path.to_vec(),
                columns: columns.to_vec(),
                cells,
            });
            return Ok(());
        }

        let mut row_obj = BTreeMap::new();
        for (col_def, cell) in columns.iter().zip(cells.into_iter()) {
            if let TableCell::Value(val) = cell {
                row_obj.insert(col_def.name.clone(), val);
            }
        }

        if is_root {
            if let Some(TautValue::Array(arr)) = &mut self.root {
                arr.push(TautValue::Object(row_obj));
            }
        } else {
            let arr = self.ensure_array_at_path(path)?;
            arr.push(TautValue::Object(row_obj));
        }
        Ok(())
    }

    fn parse_kv_or_patch_line(
        &mut self,
        path: &[PathSegment],
        is_root_array_ext: bool,
    ) -> Result<(), TautError> {
        // Layer 2 patch delete key: `~key`
        if self.peek() == Some(b'~') {
            if self.core_only {
                return Err(self.err(
                    TautErrorCode::Layer2InCoreMode,
                    "Patch key deletion (~key) is not allowed in Layer 1 Core mode",
                ));
            }
            if !self.is_patch_mode() {
                return Err(self.err(
                    TautErrorCode::PatchOpInFullMode,
                    "Patch key deletion (~key) requires '%mode patch'",
                ));
            }
            self.advance_byte(); // '~'
            let key = self.parse_key()?;
            self.skip_hws();
            self.consume_eol_or_eof()?;
            self.patch_ops.push(PatchOp::DelKey {
                path: path.to_vec(),
                key,
            });
            return Ok(());
        }

        let key_offset = self.pos;
        let key_line = self.line;
        let key_col = self.col;
        let key = self.parse_key()?;

        if self.skip_hws() == 0 {
            return Err(self.err(
                TautErrorCode::UnexpectedToken,
                format!("Expected whitespace after key '{}'", key),
            ));
        }

        let value = if self.peek() == Some(b'|') {
            let prev_section = self.active_section.clone();
            let multiline_section = match &prev_section {
                Some(p) => format!("{}.{}", p, key),
                None => key.clone(),
            };
            self.active_section = Some(multiline_section);
            let (v, truncated_mid_line) = self.parse_multiline()?;
            if !truncated_mid_line {
                self.active_section = prev_section;
            }
            v
        } else {
            let v = self.parse_inline_value(false)?;
            self.skip_hws();
            self.consume_eol_or_eof()?;
            v
        };

        if self.is_patch_mode() {
            self.patch_ops.push(PatchOp::SetKv {
                path: path.to_vec(),
                key,
                value,
            });
            return Ok(());
        }

        if is_root_array_ext {
            let obj = match &mut self.root {
                Some(TautValue::Array(arr)) => match arr.last_mut() {
                    Some(TautValue::Object(o)) => o,
                    _ => {
                        return Err(self.err(
                            TautErrorCode::EmptyCursorTarget,
                            "Root array cursor has no active object element",
                        ));
                    }
                },
                _ => {
                    return Err(self.err(
                        TautErrorCode::PathConflict,
                        "Expected root array for root cursor extension",
                    ));
                }
            };
            if obj.contains_key(&key) {
                return Err(self.err_at(
                    TautErrorCode::DuplicateKey,
                    format!("Duplicate key '{}'", key),
                    key_offset,
                    key_line,
                    key_col,
                ));
            }
            obj.insert(key, value);
            return Ok(());
        }

        if self.root.is_none() {
            self.root = Some(TautValue::Object(BTreeMap::new()));
        }
        let target = self.resolve_object_mut(path, true)?;
        if target.contains_key(&key) {
            return Err(self.err_at(
                TautErrorCode::DuplicateKey,
                format!("Duplicate key '{}'", key),
                key_offset,
                key_line,
                key_col,
            ));
        }
        target.insert(key, value);
        Ok(())
    }

    fn parse_multiline(&mut self) -> Result<(TautValue, bool), TautError> {
        let start_offset = self.pos;
        let start_line = self.line;
        let start_col = self.col;
        self.advance_byte(); // '|'
        self.skip_hws();
        let had_nl = self.consume_eol_or_eof()?;
        if !had_nl {
            return Err(self.err_at(
                TautErrorCode::EmptyMultiline,
                "Multiline block '|' must be followed by at least one '|...' line",
                start_offset,
                start_line,
                start_col,
            ));
        }

        let mut lines = Vec::new();
        let mut truncated_mid_line = false;
        loop {
            let save_pos = self.pos;
            let save_line = self.line;
            let save_col = self.col;
            self.skip_hws();
            if self.peek() != Some(b'|') {
                self.pos = save_pos;
                self.line = save_line;
                self.col = save_col;
                break;
            }
            self.advance_byte(); // '|'
            let content_start = self.pos;
            while let Some(b) = self.peek() {
                if b == b'\n' || b == b'\r' {
                    break;
                }
                self.advance_byte();
            }
            let line_content = self.input[content_start..self.pos].to_string();
            let line_had_nl = self.consume_eol_or_eof()?;
            if !line_had_nl && self.recovery_mode {
                truncated_mid_line = true;
                break;
            }
            lines.push(line_content);
        }

        if lines.is_empty() {
            return Err(self.err_at(
                TautErrorCode::EmptyMultiline,
                "Multiline block '|' must contain at least one '|...' line",
                start_offset,
                start_line,
                start_col,
            ));
        }

        Ok((TautValue::String(lines.join("\n")), truncated_mid_line))
    }

    fn parse_inline_value(&mut self, inside_container: bool) -> Result<TautValue, TautError> {
        let Some(b) = self.peek() else {
            return Err(self.err(TautErrorCode::UnexpectedToken, "Unexpected end of input while parsing value"));
        };
        match b {
            b'"' => self.parse_quoted_string().map(TautValue::String),
            b'-' | b'0'..=b'9' => self.parse_number(),
            b'[' => self.parse_inline_array(),
            b'{' => self.parse_inline_object(),
            b'$' => self.parse_alias_ref(),
            b'&' => self.parse_blob_ref(),
            b'A'..=b'Z' | b'a'..=b'z' | b'_' => self.parse_bare_value(),
            b'#' => Err(self.err(
                TautErrorCode::CommentsForbidden,
                "Comments are forbidden in TAUT",
            )),
            b'/' if matches!(self.peek_at(1), Some(b'/') | Some(b'*')) => Err(self.err(
                TautErrorCode::CommentsForbidden,
                "Comments are forbidden in TAUT",
            )),
            _ => {
                let msg = if inside_container {
                    format!("Unexpected character '{}' inside container", b as char)
                } else {
                    format!("Unexpected character '{}' while parsing value", b as char)
                };
                Err(self.err(TautErrorCode::UnexpectedToken, msg))
            }
        }
    }

    fn parse_inline_array(&mut self) -> Result<TautValue, TautError> {
        if self.inline_depth >= MAX_NESTING_DEPTH {
            return Err(self.err(
                TautErrorCode::MaxDepthExceeded,
                format!("Maximum inline nesting depth ({}) exceeded", MAX_NESTING_DEPTH),
            ));
        }
        self.inline_depth += 1;
        let res = self.parse_inline_array_inner();
        self.inline_depth -= 1;
        res
    }

    fn parse_inline_array_inner(&mut self) -> Result<TautValue, TautError> {
        let open_offset = self.pos;
        let open_line = self.line;
        let open_col = self.col;
        self.advance_byte(); // '['
        let mut items = Vec::new();
        self.skip_hws();
        if self.peek() == Some(b']') {
            self.advance_byte();
            return Ok(TautValue::Array(items));
        }
        loop {
            if self.at_eol_or_eof() {
                return Err(self.err_at(
                    TautErrorCode::UnclosedContainer,
                    "Unclosed inline array '['",
                    open_offset,
                    open_line,
                    open_col,
                ));
            }
            items.push(self.parse_inline_value(true)?);
            let hws = self.skip_hws();
            if self.peek() == Some(b']') {
                self.advance_byte();
                return Ok(TautValue::Array(items));
            }
            if self.at_eol_or_eof() {
                return Err(self.err_at(
                    TautErrorCode::UnclosedContainer,
                    "Unclosed inline array '['",
                    open_offset,
                    open_line,
                    open_col,
                ));
            }
            if hws == 0 {
                return Err(self.err(
                    TautErrorCode::UnexpectedToken,
                    "Expected whitespace between inline array elements",
                ));
            }
        }
    }

    fn parse_inline_object(&mut self) -> Result<TautValue, TautError> {
        if self.inline_depth >= MAX_NESTING_DEPTH {
            return Err(self.err(
                TautErrorCode::MaxDepthExceeded,
                format!("Maximum inline nesting depth ({}) exceeded", MAX_NESTING_DEPTH),
            ));
        }
        self.inline_depth += 1;
        let res = self.parse_inline_object_inner();
        self.inline_depth -= 1;
        res
    }

    fn parse_inline_object_inner(&mut self) -> Result<TautValue, TautError> {
        let open_offset = self.pos;
        let open_line = self.line;
        let open_col = self.col;
        self.advance_byte(); // '{'
        let mut map = BTreeMap::new();
        self.skip_hws();
        if self.peek() == Some(b'}') {
            self.advance_byte();
            return Ok(TautValue::Object(map));
        }
        loop {
            if self.at_eol_or_eof() {
                return Err(self.err_at(
                    TautErrorCode::UnclosedContainer,
                    "Unclosed inline object '{'",
                    open_offset,
                    open_line,
                    open_col,
                ));
            }
            let key_offset = self.pos;
            let key_line = self.line;
            let key_col = self.col;
            let key = self.parse_key()?;
            if self.skip_hws() == 0 {
                return Err(self.err(
                    TautErrorCode::UnexpectedToken,
                    "Expected whitespace between inline object key and value",
                ));
            }
            let val = self.parse_inline_value(true)?;
            if map.contains_key(&key) {
                return Err(self.err_at(
                    TautErrorCode::DuplicateKey,
                    format!("Duplicate key '{}' in inline object", key),
                    key_offset,
                    key_line,
                    key_col,
                ));
            }
            map.insert(key, val);
            let hws = self.skip_hws();
            if self.peek() == Some(b'}') {
                self.advance_byte();
                return Ok(TautValue::Object(map));
            }
            if self.at_eol_or_eof() {
                return Err(self.err_at(
                    TautErrorCode::UnclosedContainer,
                    "Unclosed inline object '{'",
                    open_offset,
                    open_line,
                    open_col,
                ));
            }
            if hws == 0 {
                return Err(self.err(
                    TautErrorCode::UnexpectedToken,
                    "Expected whitespace between inline object entries",
                ));
            }
        }
    }

    fn parse_alias_ref(&mut self) -> Result<TautValue, TautError> {
        let start_offset = self.pos;
        let start_line = self.line;
        let start_col = self.col;
        self.advance_byte(); // '$'
        let id = self.parse_hash_id()?;
        match self.dict.get(&id) {
            Some(val) => Ok(TautValue::String(val.clone())),
            None => Err(self.err_at(
                TautErrorCode::UndefinedAlias,
                format!("Undefined dictionary alias '${}'", id),
                start_offset,
                start_line,
                start_col,
            )),
        }
    }

    fn parse_blob_ref(&mut self) -> Result<TautValue, TautError> {
        let start_offset = self.pos;
        let start_line = self.line;
        let start_col = self.col;
        if self.core_only {
            return Err(self.err_at(
                TautErrorCode::Layer2InCoreMode,
                "Blob references (&scheme:id) are not allowed in Layer 1 Core mode",
                start_offset,
                start_line,
                start_col,
            ));
        }
        self.advance_byte(); // '&'
        let scheme = self.parse_bare_key().map_err(|_| {
            self.err_at(
                TautErrorCode::InvalidBlobRef,
                "Invalid blob reference scheme",
                start_offset,
                start_line,
                start_col,
            )
        })?;
        if self.peek() != Some(b':') {
            return Err(self.err_at(
                TautErrorCode::InvalidBlobRef,
                "Expected ':' in blob reference",
                start_offset,
                start_line,
                start_col,
            ));
        }
        self.advance_byte(); // ':'
        let id_start = self.pos;
        while let Some(b) = self.peek() {
            if is_blob_id_char(b) {
                self.advance_byte();
            } else {
                break;
            }
        }
        if self.pos == id_start {
            return Err(self.err_at(
                TautErrorCode::InvalidBlobRef,
                "Empty blob reference ID",
                start_offset,
                start_line,
                start_col,
            ));
        }
        let id = self.input[id_start..self.pos].to_string();
        let mut params = BTreeMap::new();
        while self.peek() == Some(b';') {
            self.advance_byte();
            let pk = self.parse_bare_key().map_err(|_| {
                self.err(TautErrorCode::InvalidBlobRef, "Invalid blob parameter key")
            })?;
            if self.peek() != Some(b'=') {
                return Err(self.err(
                    TautErrorCode::InvalidBlobRef,
                    "Expected '=' in blob parameter",
                ));
            }
            self.advance_byte();
            let pv_start = self.pos;
            while let Some(b) = self.peek() {
                if is_blob_id_char(b) {
                    self.advance_byte();
                } else {
                    break;
                }
            }
            if self.pos == pv_start {
                return Err(self.err(
                    TautErrorCode::InvalidBlobRef,
                    "Empty blob parameter value",
                ));
            }
            let pv = self.input[pv_start..self.pos].to_string();
            params.insert(pk, pv);
        }

        Ok(TautValue::BlobRef(TautBlobRef { scheme, id, params }))
    }

    fn parse_hash_id(&mut self) -> Result<String, TautError> {
        let start = self.pos;
        let line = self.line;
        let col = self.col;
        while let Some(b) = self.peek() {
            if matches!(b, b'0'..=b'9' | b'a'..=b'z') {
                self.advance_byte();
            } else {
                break;
            }
        }
        let len = self.pos - start;
        if len < 2 {
            return Err(self.err_at(
                TautErrorCode::InvalidHashId,
                "Hash alias ID must be at least 2 lowercase base36 characters",
                start,
                line,
                col,
            ));
        }
        // Reject trailing uppercase/invalid identifier chars attached to hash ID
        if let Some(b) = self.peek() {
            if !matches!(b, b' ' | b'\t' | b'\n' | b'\r' | b']' | b'}') {
                return Err(self.err_at(
                    TautErrorCode::InvalidHashId,
                    format!("Invalid character '{}' in hash alias ID", b as char),
                    self.pos,
                    self.line,
                    self.col,
                ));
            }
        }
        Ok(self.input[start..self.pos].to_string())
    }

    fn parse_key(&mut self) -> Result<String, TautError> {
        if self.peek() == Some(b'"') {
            self.parse_quoted_string()
        } else {
            self.parse_bare_key()
        }
    }

    fn parse_bare_key(&mut self) -> Result<String, TautError> {
        let start = self.pos;
        let Some(first) = self.peek() else {
            return Err(self.err(TautErrorCode::UnexpectedToken, "Expected key"));
        };
        if !is_ident_start(first) {
            return Err(self.err(
                TautErrorCode::UnexpectedToken,
                format!("Invalid key start character '{}'", first as char),
            ));
        }
        self.advance_byte();
        while let Some(b) = self.peek() {
            if is_key_cont(b) {
                self.advance_byte();
            } else {
                break;
            }
        }
        Ok(self.input[start..self.pos].to_string())
    }

    fn parse_bare_value(&mut self) -> Result<TautValue, TautError> {
        let start = self.pos;
        self.advance_byte(); // ident_start already checked
        while let Some(b) = self.peek() {
            if is_val_cont(b) {
                self.advance_byte();
            } else {
                break;
            }
        }
        let raw = &self.input[start..self.pos];
        match raw {
            "true" => Ok(TautValue::Bool(true)),
            "false" => Ok(TautValue::Bool(false)),
            "null" => Ok(TautValue::Null),
            _ => Ok(TautValue::String(raw.to_string())),
        }
    }

    fn parse_number(&mut self) -> Result<TautValue, TautError> {
        let start = self.pos;
        let line = self.line;
        let col = self.col;
        if self.peek() == Some(b'-') {
            self.advance_byte();
        }
        match self.peek() {
            Some(b'0') => {
                self.advance_byte();
                if matches!(self.peek(), Some(b'0'..=b'9')) {
                    return Err(self.err_at(
                        TautErrorCode::InvalidNumber,
                        "Leading zeros are not allowed in numbers",
                        start,
                        line,
                        col,
                    ));
                }
            }
            Some(b'1'..=b'9') => {
                while matches!(self.peek(), Some(b'0'..=b'9')) {
                    self.advance_byte();
                }
            }
            _ => {
                return Err(self.err_at(
                    TautErrorCode::InvalidNumber,
                    "Invalid number literal",
                    start,
                    line,
                    col,
                ));
            }
        }
        if self.peek() == Some(b'.') {
            self.advance_byte();
            if !matches!(self.peek(), Some(b'0'..=b'9')) {
                return Err(self.err_at(
                    TautErrorCode::InvalidNumber,
                    "Expected digit after decimal point",
                    start,
                    line,
                    col,
                ));
            }
            while matches!(self.peek(), Some(b'0'..=b'9')) {
                self.advance_byte();
            }
        }
        if matches!(self.peek(), Some(b'e') | Some(b'E')) {
            self.advance_byte();
            if matches!(self.peek(), Some(b'+') | Some(b'-')) {
                self.advance_byte();
            }
            if !matches!(self.peek(), Some(b'0'..=b'9')) {
                return Err(self.err_at(
                    TautErrorCode::InvalidNumber,
                    "Expected digit in number exponent",
                    start,
                    line,
                    col,
                ));
            }
            while matches!(self.peek(), Some(b'0'..=b'9')) {
                self.advance_byte();
            }
        }
        // Must end on delimiter
        if let Some(b) = self.peek() {
            if !matches!(b, b' ' | b'\t' | b'\n' | b'\r' | b']' | b'}') {
                return Err(self.err_at(
                    TautErrorCode::InvalidNumber,
                    format!("Invalid trailing character '{}' in number", b as char),
                    self.pos,
                    self.line,
                    self.col,
                ));
            }
        }

        let slice = &self.input[start..self.pos];
        let n: f64 = slice.parse().map_err(|_| {
            self.err_at(
                TautErrorCode::InvalidNumber,
                format!("Invalid number '{}'", slice),
                start,
                line,
                col,
            )
        })?;
        if !n.is_finite() {
            return Err(self.err_at(
                TautErrorCode::InvalidNumber,
                format!("Non-finite number '{}'", slice),
                start,
                line,
                col,
            ));
        }
        Ok(TautValue::number(n))
    }

    fn parse_quoted_string(&mut self) -> Result<String, TautError> {
        let start_offset = self.pos;
        let start_line = self.line;
        let start_col = self.col;
        self.advance_byte(); // '"'
        let mut out = String::new();

        while let Some(b) = self.peek() {
            if b == b'"' {
                self.advance_byte();
                return Ok(out);
            }
            if b == b'\n' || b == b'\r' {
                return Err(self.err_at(
                    TautErrorCode::UnterminatedString,
                    "Unterminated quoted string",
                    start_offset,
                    start_line,
                    start_col,
                ));
            }
            if b < 0x20 {
                return Err(self.err(
                    TautErrorCode::UnescapedControlChar,
                    format!("Unescaped control character 0x{:02X} in string", b),
                ));
            }
            if b == b'\\' {
                self.advance_byte();
                let Some(esc) = self.advance_byte() else {
                    return Err(self.err_at(
                        TautErrorCode::UnterminatedString,
                        "Unterminated escape sequence",
                        start_offset,
                        start_line,
                        start_col,
                    ));
                };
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
                            if self.peek() == Some(b'\\') && self.peek_at(1) == Some(b'u') {
                                self.advance_byte();
                                self.advance_byte();
                                let low = self.parse_hex4()?;
                                if (0xDC00..=0xDFFF).contains(&low) {
                                    let cp = 0x10000
                                        + (((code as u32 - 0xD800) << 10)
                                            | (low as u32 - 0xDC00));
                                    if let Some(ch) = char::from_u32(cp) {
                                        out.push(ch);
                                    } else {
                                        return Err(self.err(
                                            TautErrorCode::InvalidEscape,
                                            "Invalid Unicode surrogate pair",
                                        ));
                                    }
                                } else {
                                    return Err(self.err(
                                        TautErrorCode::InvalidEscape,
                                        "Invalid low surrogate in \\u escape",
                                    ));
                                }
                            } else {
                                return Err(self.err(
                                    TautErrorCode::InvalidEscape,
                                    "Unpaired high surrogate in \\u escape",
                                ));
                            }
                        } else if (0xDC00..=0xDFFF).contains(&code) {
                            return Err(self.err(
                                TautErrorCode::InvalidEscape,
                                "Unexpected low surrogate in \\u escape",
                            ));
                        } else if let Some(ch) = char::from_u32(code as u32) {
                            out.push(ch);
                        } else {
                            return Err(self.err(
                                TautErrorCode::InvalidEscape,
                                "Invalid Unicode scalar value",
                            ));
                        }
                    }
                    _ => {
                        return Err(self.err(
                            TautErrorCode::InvalidEscape,
                            format!("Invalid string escape '\\{}'", esc as char),
                        ));
                    }
                }
            } else {
                let ch = self.input[self.pos..].chars().next().unwrap();
                let len = ch.len_utf8();
                out.push(ch);
                self.pos += len;
                self.col += 1;
            }
        }

        Err(self.err_at(
            TautErrorCode::UnterminatedString,
            "Unterminated quoted string",
            start_offset,
            start_line,
            start_col,
        ))
    }

    fn parse_hex4(&mut self) -> Result<u16, TautError> {
        if self.pos + 4 > self.bytes.len() {
            return Err(self.err(
                TautErrorCode::InvalidEscape,
                "Incomplete \\uXXXX escape sequence",
            ));
        }
        let slice = &self.input[self.pos..self.pos + 4];
        let val = u16::from_str_radix(slice, 16).map_err(|_| {
            self.err(
                TautErrorCode::InvalidEscape,
                format!("Invalid hex escape '\\u{}'", slice),
            )
        })?;
        for _ in 0..4 {
            self.advance_byte();
        }
        Ok(val)
    }

    fn resolve_object_mut(
        &mut self,
        path: &[PathSegment],
        create_missing: bool,
    ) -> Result<&mut TautObject, TautError> {
        let (pos, line, col) = (self.pos, self.line, self.col);
        let Some(ref mut root_val) = self.root else {
            return Err(TautError::new(
                TautErrorCode::PathConflict,
                "Missing root value",
                pos,
                line,
                col,
            ));
        };

        let mut cur: &mut TautValue = root_val;
        for seg in path {
            if seg.key.is_empty() && seg.cursor {
                // Root array cursor `@[].sub`
                cur = match cur {
                    TautValue::Array(arr) => arr.last_mut().ok_or_else(|| {
                        TautError::new(
                            TautErrorCode::EmptyCursorTarget,
                            "Root array cursor has no elements",
                            pos,
                            line,
                            col,
                        )
                    })?,
                    _ => {
                        return Err(TautError::new(
                            TautErrorCode::PathConflict,
                            "Expected root array for cursor segment",
                            pos,
                            line,
                            col,
                        ));
                    }
                };
                continue;
            }

            let obj = match cur {
                TautValue::Object(map) => map,
                _ => {
                    return Err(TautError::new(
                        TautErrorCode::PathConflict,
                        format!("Path segment '{}' conflicts with non-object", seg.key),
                        pos,
                        line,
                        col,
                    ));
                }
            };

            if seg.cursor {
                let entry = obj.get_mut(&seg.key).ok_or_else(|| {
                    TautError::new(
                        TautErrorCode::EmptyCursorTarget,
                        format!("Cursor target '{}' does not exist", seg.key),
                        pos,
                        line,
                        col,
                    )
                })?;
                cur = match entry {
                    TautValue::Array(arr) => arr.last_mut().ok_or_else(|| {
                        TautError::new(
                            TautErrorCode::EmptyCursorTarget,
                            format!("Cursor target '{}[]' is empty", seg.key),
                            pos,
                            line,
                            col,
                        )
                    })?,
                    _ => {
                        return Err(TautError::new(
                            TautErrorCode::PathConflict,
                            format!("Cursor target '{}' is not an array", seg.key),
                            pos,
                            line,
                            col,
                        ));
                    }
                };
            } else {
                if !obj.contains_key(&seg.key) {
                    if !create_missing {
                        return Err(TautError::new(
                            TautErrorCode::EmptyCursorTarget,
                            format!("Path segment '{}' does not exist", seg.key),
                            pos,
                            line,
                            col,
                        ));
                    }
                    obj.insert(seg.key.clone(), TautValue::Object(BTreeMap::new()));
                }
                cur = obj.get_mut(&seg.key).unwrap();
            }
        }

        match cur {
            TautValue::Object(map) => Ok(map),
            _ => Err(TautError::new(
                TautErrorCode::PathConflict,
                "Target path resolves to a non-object value",
                pos,
                line,
                col,
            )),
        }
    }

    fn ensure_array_at_path(&mut self, path: &[PathSegment]) -> Result<&mut TautArray, TautError> {
        let (pos, line, col) = (self.pos, self.line, self.col);
        if path.is_empty() {
            return match &mut self.root {
                Some(TautValue::Array(arr)) => Ok(arr),
                _ => Err(TautError::new(
                    TautErrorCode::PathConflict,
                    "Root is not an array",
                    pos,
                    line,
                    col,
                )),
            };
        }
        let (last, parent_path) = path.split_last().unwrap();
        let parent = self.resolve_object_mut(parent_path, true)?;
        if !parent.contains_key(&last.key) {
            parent.insert(last.key.clone(), TautValue::Array(Vec::new()));
        }
        match parent.get_mut(&last.key).unwrap() {
            TautValue::Array(arr) => Ok(arr),
            _ => Err(TautError::new(
                TautErrorCode::PathConflict,
                format!("Path '{}' conflicts with existing non-array value", last.key),
                pos,
                line,
                col,
            )),
        }
    }
}

fn validate_type_hint(val: &TautValue, tc: TautTypeCode, nullable: bool) -> Result<(), String> {
    if matches!(val, TautValue::Null) {
        return if nullable {
            Ok(())
        } else {
            Err("null is not allowed for non-nullable column".to_string())
        };
    }
    let ok = match tc {
        TautTypeCode::Int => matches!(val, TautValue::Number(n) if n.fract() == 0.0),
        TautTypeCode::Number => matches!(val, TautValue::Number(_)),
        TautTypeCode::String => matches!(val, TautValue::String(_)),
        TautTypeCode::Bool => matches!(val, TautValue::Bool(_)),
        TautTypeCode::Array => matches!(val, TautValue::Array(_)),
        TautTypeCode::Object => matches!(val, TautValue::Object(_)),
    };
    if ok {
        Ok(())
    } else {
        Err(format!("value does not match type hint {:?}", tc))
    }
}

fn format_path_display(path: &[PathSegment]) -> String {
    let mut parts = Vec::with_capacity(path.len());
    for seg in path {
        if seg.key.is_empty() && seg.cursor {
            parts.push("[]".to_string());
        } else if seg.cursor {
            parts.push(format!("{}[]", seg.key));
        } else {
            parts.push(seg.key.clone());
        }
    }
    parts.join(".")
}

fn is_ident_start(b: u8) -> bool {
    b.is_ascii_alphabetic() || b == b'_'
}

fn is_key_cont(b: u8) -> bool {
    b.is_ascii_alphanumeric() || b == b'_' || b == b'-'
}

fn is_val_cont(b: u8) -> bool {
    b.is_ascii_alphanumeric() || matches!(b, b'_' | b'-' | b'.' | b'/' | b':')
}

fn is_blob_id_char(b: u8) -> bool {
    b.is_ascii_alphanumeric() || matches!(b, b'_' | b'-' | b'.' | b'/')
}
