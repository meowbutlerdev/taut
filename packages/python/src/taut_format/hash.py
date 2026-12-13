from __future__ import annotations

from collections.abc import Sequence

_FNV_OFFSET_BASIS = 0xCBF29CE484222325
_FNV_PRIME = 0x100000001B3
_MASK_64 = 0xFFFFFFFFFFFFFFFF
_BASE36_ALPHABET = "0123456789abcdefghijklmnopqrstuvwxyz"


def _to_base36(value: int) -> str:
    if value == 0:
        return "0"
    digits: list[str] = []
    n = value
    while n > 0:
        n, rem = divmod(n, 36)
        digits.append(_BASE36_ALPHABET[rem])
    digits.reverse()
    return "".join(digits)


def fnv1a64_base36(text: str) -> str:
    """Compute the 13-char zero-padded lowercase Base36 FNV-1a 64-bit hash over UTF-8 bytes."""
    h = _FNV_OFFSET_BASIS
    for byte in text.encode("utf-8"):
        h = ((h ^ byte) * _FNV_PRIME) & _MASK_64
    return _to_base36(h).rjust(13, "0")


def utf8_byte_length(text: str) -> int:
    """Return the UTF-8 byte length of `text`."""
    return len(text.encode("utf-8"))


def build_intern_dictionary(
    strings: Sequence[str],
) -> tuple[dict[str, str], list[tuple[str, str]]]:
    """Deterministically assign collision-free hash IDs (`slice[1:5]`, extending on collision)."""
    if not strings:
        return {}, []

    full_hashes = {s: fnv1a64_base36(s) for s in strings}
    assigned = {s: 4 for s in strings}

    has_collision = True
    while has_collision:
        has_collision = False
        buckets: dict[str, list[str]] = {}
        for s in strings:
            length = assigned[s]
            alias_id = full_hashes[s][1 : 1 + length]
            bucket = buckets.get(alias_id)
            if bucket is not None:
                bucket.append(s)
            else:
                buckets[alias_id] = [s]

        for group in buckets.values():
            if len(group) > 1:
                has_collision = True
                for s in group:
                    if assigned[s] < 12:
                        assigned[s] += 1
                    else:
                        has_collision = False

    string_to_id: dict[str, str] = {}
    entries: list[tuple[str, str]] = []
    for s in strings:
        length = assigned[s]
        alias_id = full_hashes[s][1 : 1 + length]
        string_to_id[s] = alias_id
        entries.append((alias_id, s))

    entries.sort(key=lambda pair: pair[0])
    return string_to_id, entries
