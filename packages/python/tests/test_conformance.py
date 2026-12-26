from __future__ import annotations

import json
import unittest
from pathlib import Path
from typing import Any

from taut_format import (
    TautError,
    apply_patch,
    fnv1a64_base36,
    format_taut,
    parse,
    parse_core,
    recover,
    stringify,
)

CONFORMANCE_DIR = Path(__file__).resolve().parents[3] / "spec" / "conformance"


def strict_json_equal(a: Any, b: Any) -> bool:
    """Deep JSON equality that strictly distinguishes bool from int/float."""
    if isinstance(a, bool) or isinstance(b, bool):
        return type(a) is type(b) and a == b
    if isinstance(a, (int, float)) and isinstance(b, (int, float)):
        return a == b
    if type(a) is not type(b):
        return False
    if isinstance(a, list):
        return len(a) == len(b) and all(strict_json_equal(x, y) for x, y in zip(a, b))
    if isinstance(a, dict):
        if a.keys() != b.keys():
            return False
        return all(strict_json_equal(a[k], b[k]) for k in a)
    return a == b


def load_fixtures(subdir: str) -> list[tuple[str, list[dict[str, Any]]]]:
    target_dir = CONFORMANCE_DIR / subdir
    result: list[tuple[str, list[dict[str, Any]]]] = []
    for path in sorted(target_dir.glob("*.json")):
        raw = json.loads(path.read_text(encoding="utf-8"))
        result.append((path.name, raw["cases"]))
    return result


class TestTautConformance(unittest.TestCase):
    def assertStrictJsonEqual(self, actual: Any, expected: Any, msg: str = "") -> None:
        if not strict_json_equal(actual, expected):
            self.fail(f"{msg}\nExpected: {expected!r}\nActual:   {actual!r}")

    def test_valid_vectors(self) -> None:
        count = 0
        for filename, cases in load_fixtures("valid"):
            for tc in cases:
                count += 1
                with self.subTest(suite=filename, id=tc["id"]):
                    actual = parse_core(tc["input"])
                    self.assertStrictJsonEqual(actual, tc["expected"], tc["description"])
                    if "checkOwnProperty" in tc and isinstance(actual, dict):
                        for prop in tc["checkOwnProperty"]:
                            self.assertIn(prop, actual)
        self.assertGreaterEqual(count, 40)

    def test_invalid_vectors(self) -> None:
        count = 0
        for filename, cases in load_fixtures("invalid"):
            for tc in cases:
                count += 1
                with self.subTest(suite=filename, id=tc["id"]):
                    with self.assertRaises(TautError):
                        parse_core(tc["input"])
        self.assertGreaterEqual(count, 25)

    def test_roundtrip_vectors(self) -> None:
        count = 0
        for filename, cases in load_fixtures("roundtrip"):
            for tc in cases:
                count += 1
                with self.subTest(suite=filename, id=tc["id"]):
                    serialized = stringify(tc["json"])
                    if "canonical" in tc:
                        self.assertEqual(serialized, tc["canonical"], tc["description"])
                    if tc.get("expectInterning") is True and "internedStrings" in tc:
                        for s in tc["internedStrings"]:
                            expected_hash = fnv1a64_base36(s)[1:5]
                            self.assertIn(
                                f"${expected_hash} {json.dumps(s, ensure_ascii=False)}\n",
                                serialized,
                            )
                    reparsed = parse_core(serialized)
                    self.assertStrictJsonEqual(reparsed, tc["json"], f"roundtrip {tc['id']}")
                    self.assertEqual(stringify(reparsed), serialized)
                    if "nonCanonicalInput" in tc and "canonical" in tc:
                        self.assertEqual(format_taut(tc["nonCanonicalInput"]), tc["canonical"])
        self.assertGreaterEqual(count, 25)

    def test_truncation_vectors(self) -> None:
        count = 0
        for filename, cases in load_fixtures("truncation"):
            for tc in cases:
                count += 1
                with self.subTest(suite=filename, id=tc["id"]):
                    res = recover(tc["input"])
                    exp = tc["expected"]
                    if exp["expectError"]:
                        self.assertIsNotNone(res.error)
                        self.assertFalse(res.truncated)
                    else:
                        self.assertIsNone(res.error)
                        self.assertEqual(res.truncated, exp["truncated"])
                        self.assertEqual(res.active_section, exp["activeSection"])
                        self.assertStrictJsonEqual(res.value, exp["value"])
        self.assertGreaterEqual(count, 6)

    def test_layer2_vectors(self) -> None:
        count = 0
        for filename, cases in load_fixtures("layer2"):
            for tc in cases:
                count += 1
                with self.subTest(suite=filename, id=tc["id"]):
                    kind = tc["kind"]
                    if kind == "envelope":
                        res = parse(tc["input"])
                        self.assertEqual(res.truncated, tc["expectedTruncated"])
                        self.assertStrictJsonEqual(res.meta, tc["expectedMeta"])
                        self.assertStrictJsonEqual(res.data, tc["expectedData"])
                    elif kind == "patch":
                        patched = apply_patch(tc["base"], tc["patch"])
                        self.assertStrictJsonEqual(patched, tc["expected"])
                    elif kind == "blob":
                        res = parse(tc["input"])
                        self.assertStrictJsonEqual(res.data, tc["expectedData"])
                        with self.assertRaises(TautError):
                            parse_core(tc["input"])
        self.assertEqual(count, 4)

    def test_max_nesting_depth_rejected(self) -> None:
        deep_arr = "@= " + ("[" * 2000) + ("]" * 2000)
        with self.assertRaises(TautError) as arr_ctx:
            parse_core(deep_arr)
        self.assertEqual(arr_ctx.exception.code, "MAX_DEPTH_EXCEEDED")

        deep_obj = "@= " + ("{a " * 2000) + "1" + ("}" * 2000)
        with self.assertRaises(TautError) as obj_ctx:
            parse_core(deep_obj)
        self.assertEqual(obj_ctx.exception.code, "MAX_DEPTH_EXCEEDED")


if __name__ == "__main__":
    unittest.main()
