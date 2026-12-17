use std::collections::BTreeMap;

use crate::error::TautError;

pub type TautObject = BTreeMap<String, TautValue>;
pub type TautArray = Vec<TautValue>;

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct TautBlobRef {
    pub scheme: String,
    pub id: String,
    pub params: BTreeMap<String, String>,
}

#[derive(Debug, Clone)]
pub enum TautValue {
    Null,
    Bool(bool),
    Number(f64),
    String(String),
    Array(TautArray),
    Object(TautObject),
    BlobRef(TautBlobRef),
}

impl TautValue {
    pub fn number(n: f64) -> Self {
        Self::Number(if n == 0.0 { 0.0 } else { n })
    }

    pub fn is_object(&self) -> bool {
        matches!(self, Self::Object(_))
    }

    pub fn is_array(&self) -> bool {
        matches!(self, Self::Array(_))
    }

    pub fn is_blob_ref(&self) -> bool {
        matches!(self, Self::BlobRef(_))
    }

    pub fn as_object(&self) -> Option<&TautObject> {
        match self {
            Self::Object(map) => Some(map),
            _ => None,
        }
    }

    pub fn as_object_mut(&mut self) -> Option<&mut TautObject> {
        match self {
            Self::Object(map) => Some(map),
            _ => None,
        }
    }

    pub fn as_array(&self) -> Option<&TautArray> {
        match self {
            Self::Array(arr) => Some(arr),
            _ => None,
        }
    }

    pub fn as_array_mut(&mut self) -> Option<&mut TautArray> {
        match self {
            Self::Array(arr) => Some(arr),
            _ => None,
        }
    }

    pub fn as_str(&self) -> Option<&str> {
        match self {
            Self::String(s) => Some(s),
            _ => None,
        }
    }

    pub fn as_f64(&self) -> Option<f64> {
        match self {
            Self::Number(n) => Some(*n),
            _ => None,
        }
    }

    pub fn as_bool(&self) -> Option<bool> {
        match self {
            Self::Bool(b) => Some(*b),
            _ => None,
        }
    }
}

impl PartialEq for TautValue {
    fn eq(&self, other: &Self) -> bool {
        match (self, other) {
            (Self::Null, Self::Null) => true,
            (Self::Bool(a), Self::Bool(b)) => a == b,
            (Self::Number(a), Self::Number(b)) => {
                if a.is_nan() && b.is_nan() {
                    true
                } else {
                    *a == *b
                }
            }
            (Self::String(a), Self::String(b)) => a == b,
            (Self::Array(a), Self::Array(b)) => a == b,
            (Self::Object(a), Self::Object(b)) => a == b,
            (Self::BlobRef(a), Self::BlobRef(b)) => a == b,
            _ => false,
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum TautTypeCode {
    Int,
    Number,
    String,
    Bool,
    Array,
    Object,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct TautColumnDef {
    pub name: String,
    pub is_primary_key: bool,
    pub type_code: Option<TautTypeCode>,
    pub nullable: bool,
}

#[derive(Debug, Clone, Default, PartialEq)]
pub struct TautMeta {
    pub v: Option<f64>,
    pub mode: Option<String>,
    pub count: Option<BTreeMap<String, f64>>,
    pub schema: Option<String>,
    pub src: Option<String>,
    pub extra: BTreeMap<String, TautValue>,
}

impl TautMeta {
    pub fn is_empty(&self) -> bool {
        self.v.is_none()
            && self.mode.is_none()
            && self.count.is_none()
            && self.schema.is_none()
            && self.src.is_none()
            && self.extra.is_empty()
    }
}

#[derive(Debug, Clone, Copy, Default)]
pub struct ParseOptions {
    pub core_only: bool,
}

#[derive(Debug, Clone, PartialEq)]
pub struct ParseResult {
    pub data: TautValue,
    pub meta: TautMeta,
    pub truncated: bool,
    pub warnings: Vec<String>,
}

#[derive(Debug, Clone, PartialEq)]
pub struct RecoveryResult {
    pub value: Option<TautValue>,
    pub meta: TautMeta,
    pub truncated: bool,
    pub truncated_at: Option<usize>,
    pub active_section: Option<String>,
    pub error: Option<TautError>,
}

#[derive(Debug, Clone)]
pub struct StringifyOptions {
    pub intern: bool,
    pub meta: Option<TautMeta>,
}

impl Default for StringifyOptions {
    fn default() -> Self {
        Self {
            intern: true,
            meta: None,
        }
    }
}

#[derive(Debug, Clone, PartialEq)]
pub enum StreamRecordKind {
    Kv,
    Row,
    Root,
}

#[derive(Debug, Clone, PartialEq)]
pub struct StreamRecord {
    pub section: Option<String>,
    pub kind: StreamRecordKind,
    pub key: Option<String>,
    pub value: TautValue,
}
