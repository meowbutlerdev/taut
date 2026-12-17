//! **TAUT** (*Token-Aligned Unified Text*, Spec v1.1) official zero-dependency Rust implementation.
//!
//! Provides a 1-byte LL(1) single-pass parser, deterministic Canonical Form serializer,
//! heuristic-free streaming truncation recovery (`@.`), Layer 2 incremental patch applier,
//! and built-in RFC 8259 JSON conversion bridges with zero external dependencies.

pub mod error;
pub mod hash;
pub mod json;
pub mod parser;
pub mod patch;
pub mod recovery;
pub mod serializer;
pub mod value;

pub use error::{TautError, TautErrorCode};
pub use hash::{build_intern_dictionary, fnv1a64_base36, utf8_byte_length};
pub use json::{parse_json, stringify_json, stringify_json_pretty};
pub use parser::{parse, parse_core, parse_with_recovery};
pub use patch::apply_patch;
pub use recovery::{recover, TautStreamParser};
pub use serializer::{format, stringify};
pub use value::{
    ParseOptions, ParseResult, RecoveryResult, StreamRecord, StreamRecordKind, StringifyOptions,
    TautArray, TautBlobRef, TautColumnDef, TautMeta, TautObject, TautTypeCode, TautValue,
};

/// Encodes a JSON string directly into Canonical TAUT.
pub fn from_json(json_str: &str, options: &StringifyOptions) -> Result<String, TautError> {
    let val = parse_json(json_str)
        .map_err(|msg| TautError::new(TautErrorCode::UnexpectedToken, msg, 0, 1, 1))?;
    stringify(&val, options)
}

/// Decodes a TAUT Core string directly into a compact JSON string.
pub fn to_json(taut_str: &str) -> Result<String, TautError> {
    let val = parse_core(taut_str)?;
    stringify_json(&val)
        .map_err(|msg| TautError::new(TautErrorCode::InvalidNumber, msg, 0, 1, 1))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn json_roundtrip_and_canonical_format() {
        let raw = r#"{"users":[{"id":1,"name":"Alice"},{"id":2,"name":"Bob"}]}"#;
        let taut = from_json(raw, &StringifyOptions::default()).unwrap();
        assert!(taut.contains("@users[id name]\n1 Alice\n2 Bob\n@.\n"));
        let back = to_json(&taut).unwrap();
        assert_eq!(parse_json(&back).unwrap(), parse_json(raw).unwrap());
    }

    #[test]
    fn deterministic_truncation_recovery() {
        let rec = recover("@users[id name]\n1 Alice\n2 Bob\n", ParseOptions::default());
        assert!(rec.truncated);
        assert!(rec.error.is_none());
        assert_eq!(rec.active_section.as_deref(), Some("users"));
        assert!(rec.value.is_some());
    }

    #[test]
    fn layer2_incremental_patch() {
        let base = parse_json(r#"{"users":[{"id":1,"name":"Alice","active":false}]}"#).unwrap();
        let patch = "%v 1\n%mode patch\n@users[id!:i active:b]\n1 true\n@.\n";
        let updated = apply_patch(&base, patch).unwrap();
        let expected = parse_json(r#"{"users":[{"id":1,"name":"Alice","active":true}]}"#).unwrap();
        assert_eq!(updated, expected);
    }

    #[test]
    fn stream_parser_emits_rows() {
        let mut sp = TautStreamParser::new(ParseOptions::default(), true);
        let rows = sp.push("@users[id name]\n1 Alice\n2 Bob\n@.\n");
        let res = sp.finish();
        assert!(!res.truncated);
        assert!(sp.is_complete());
        assert_eq!(rows.len(), 2);
    }
}
