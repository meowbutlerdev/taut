"""Zero-dependency Python implementation of TAUT (Token-Aligned Unified Text, Spec v1.1)."""

from .errors import TautError, TautErrorCode
from .hash import build_intern_dictionary, fnv1a64_base36, utf8_byte_length
from .parser import is_blob_ref, parse, parse_core, parse_with_recovery
from .patch import apply_patch
from .recovery import TautStreamParser, recover
from .serializer import format_taut, stringify
from .types import (
    JsonArray,
    JsonObject,
    JsonPrimitive,
    JsonValue,
    ParseResult,
    RecoveryResult,
    StreamRecord,
    TautArray,
    TautBlobRef,
    TautColumnDef,
    TautMeta,
    TautObject,
    TautTypeCode,
    TautValue,
)

# Python json-module ergonomics aliases
dumps = stringify
loads = parse_core

__version__ = "1.10.0"  # x-release-please-version

__all__ = [
    "__version__",
    "TautError",
    "TautErrorCode",
    "TautBlobRef",
    "TautColumnDef",
    "TautMeta",
    "TautTypeCode",
    "TautArray",
    "TautObject",
    "TautValue",
    "JsonPrimitive",
    "JsonArray",
    "JsonObject",
    "JsonValue",
    "ParseResult",
    "RecoveryResult",
    "StreamRecord",
    "TautStreamParser",
    "is_blob_ref",
    "parse_core",
    "parse",
    "parse_with_recovery",
    "recover",
    "stringify",
    "format_taut",
    "apply_patch",
    "dumps",
    "loads",
    "fnv1a64_base36",
    "build_intern_dictionary",
    "utf8_byte_length",
]
