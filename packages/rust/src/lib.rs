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
