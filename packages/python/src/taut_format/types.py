from __future__ import annotations

from dataclasses import dataclass, field
from typing import Any, Literal, TypedDict

JsonPrimitive = None | bool | int | float | str
JsonArray = list["JsonValue"]
JsonObject = dict[str, "JsonValue"]
JsonValue = JsonPrimitive | JsonArray | JsonObject


class TautBlobRef(TypedDict):
    kind: Literal["blob_ref"]
    scheme: str
    id: str
    params: dict[str, str]


TautArray = list["TautValue"]
TautObject = dict[str, "TautValue"]
TautValue = JsonPrimitive | TautBlobRef | TautArray | TautObject

TautTypeCode = Literal["i", "n", "s", "b", "a", "o"]
TautMeta = dict[str, Any]


@dataclass(frozen=True, slots=True)
class TautColumnDef:
    name: str
    is_primary_key: bool = False
    type_code: TautTypeCode | None = None
    nullable: bool = False


@dataclass(frozen=True, slots=True)
class ParseResult:
    data: TautValue
    meta: TautMeta = field(default_factory=dict)
    truncated: bool = False
    warnings: list[str] = field(default_factory=list)


@dataclass(frozen=True, slots=True)
class RecoveryResult:
    value: TautValue | None
    meta: TautMeta = field(default_factory=dict)
    truncated: bool = False
    truncated_at: int | None = None
    active_section: str | None = None
    error: Exception | None = None


@dataclass(frozen=True, slots=True)
class StreamRecord:
    section: str | None
    kind: Literal["kv", "row", "root"]
    value: TautValue
    key: str | None = None
