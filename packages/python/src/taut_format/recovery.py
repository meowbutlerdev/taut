from __future__ import annotations

from collections.abc import Callable
from typing import Any

from .parser import parse_core, parse_with_recovery
from .types import RecoveryResult, StreamRecord, TautValue


def recover(text: str, *, core_only: bool = False) -> RecoveryResult:
    """Heuristic-free deterministic truncation recovery for TAUT streams."""
    return parse_with_recovery(text, core_only=core_only)


class TautStreamParser:
    """Incremental line-oriented streaming parser for TAUT (Spec v1.1)."""

    def __init__(
        self,
        *,
        core_only: bool = False,
        on_record: Callable[[StreamRecord], None] | None = None,
        retain_buffer: bool = True,
    ) -> None:
        self._core_only = core_only
        self._on_record = on_record
        self._retain_buffer = retain_buffer

        self._full_buffer_parts: list[str] = []
        self._pending_line = ""
        self._saw_eof = False
        self._current_section: str | None = None
        self._current_table_header_line: str | None = None
        self._table_headers: dict[str, str] = {}
        self._dict_block_parts: list[str] = []
        self._in_body = False
        self._emitted_count = 0

    @property
    def record_count(self) -> int:
        return self._emitted_count

    @property
    def is_complete(self) -> bool:
        return self._saw_eof

    def push(self, chunk: str) -> None:
        """Append a UTF-8 text chunk and immediately emit any completed records."""
        if self._retain_buffer:
            self._full_buffer_parts.append(chunk)

        if self._on_record is None and self._retain_buffer:
            return

        combined = self._pending_line + chunk if self._pending_line else chunk
        self._pending_line = ""

        start = 0
        while True:
            idx = combined.find("\n", start)
            if idx == -1:
                break
            line = combined[start : idx + 1]
            start = idx + 1
            self._process_incremental_line(line)

        if start < len(combined):
            self._pending_line = combined[start:]

    def _process_incremental_line(self, raw_line: str) -> None:
        trimmed = raw_line.strip()
        if not trimmed:
            return

        first = trimmed[0]

        if first == "%" and not self._in_body:
            return

        if first == "$" and not self._in_body:
            self._dict_block_parts.append(raw_line)
            return

        if first == "@":
            self._in_body = True
            if trimmed == "@.":
                self._saw_eof = True
                self._current_section = None
                self._current_table_header_line = None
                return
            if trimmed.startswith("@="):
                self._current_section = "@="
                self._current_table_header_line = None
                if self._on_record is not None and not trimmed.endswith("|"):
                    dict_block = "".join(self._dict_block_parts)
                    val = parse_core(f"{dict_block}{raw_line}@.\n")
                    self._emitted_count += 1
                    self._on_record(StreamRecord(section="@=", kind="root", value=val))
                return
            if trimmed.endswith("[+]"):
                sec = "[]" if trimmed == "@[+]" else trimmed[1:-3]
                self._current_section = sec
                self._current_table_header_line = self._table_headers.get(sec)
                return
            if trimmed.endswith("[.]"):
                sec = "[]" if trimmed == "@[.]" else trimmed[1:-3]
                self._current_section = sec
                self._current_table_header_line = None
                return
            last_bracket = trimmed.rfind("[")
            if (
                trimmed.endswith("]")
                and last_bracket != -1
                and not trimmed.endswith("[]")
                and not trimmed.endswith("[+]")
                and not trimmed.endswith("[.]")
            ):
                sec = "[]" if last_bracket == 1 else trimmed[1:last_bracket]
                self._table_headers[sec] = raw_line
                self._current_table_header_line = raw_line
                self._current_section = sec
            else:
                self._current_table_header_line = None
                self._current_section = trimmed[1:]
            return

        self._in_body = True
        if self._on_record is None:
            return

        if self._current_table_header_line is not None:
            dict_block = "".join(self._dict_block_parts)
            mini_doc = f"{dict_block}{self._current_table_header_line}{raw_line}@.\n"
            parsed = parse_core(mini_doc)
            row_val: TautValue = parsed
            if isinstance(parsed, list) and parsed:
                row_val = parsed[0]
            elif isinstance(parsed, dict):
                cur: Any = parsed
                while isinstance(cur, dict) and cur:
                    first_key = next(iter(cur))
                    cur = cur[first_key]
                if isinstance(cur, list) and cur:
                    row_val = cur[0]
            self._emitted_count += 1
            self._on_record(
                StreamRecord(
                    section=self._current_section,
                    kind="row",
                    value=row_val,
                )
            )

    def snapshot(self) -> RecoveryResult:
        """Return a deterministic recovery snapshot of all lines committed so far."""
        if not self._retain_buffer:
            return RecoveryResult(
                value=None,
                meta={},
                truncated=not self._saw_eof,
                truncated_at=None if self._saw_eof else len(self._pending_line),
                active_section=self._current_section,
                error=None,
            )
        return parse_with_recovery("".join(self._full_buffer_parts), core_only=self._core_only)

    def finish(self) -> RecoveryResult:
        """Finalize the stream and return the final recovery result."""
        if self._pending_line.strip() == "@.":
            self._saw_eof = True
            self._pending_line = ""
            self._current_section = None
        return self.snapshot()

    def reset(self) -> None:
        """Reset internal stream state for reuse."""
        self._full_buffer_parts.clear()
        self._pending_line = ""
        self._saw_eof = False
        self._current_section = None
        self._current_table_header_line = None
        self._table_headers.clear()
        self._dict_block_parts.clear()
        self._in_body = False
        self._emitted_count = 0
