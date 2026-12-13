from __future__ import annotations

import random
import unittest
from typing import Any

from taut_format import parse_core, stringify

from test_conformance import strict_json_equal

TRICKY_STRINGS = [
    "",
    "true",
    "false",
    "null",
    "NO",
    "yes",
    "0123",
    "-0",
    "~",
    "@.",
    "$a9f2",
    "hello world",
    "a/b:c.d-e_f",
    "line1\nline2\n\nline4",
    "with\ttab\nand\n|pipe",
    'quote"and\\slash',
    "한국어 🚀 emoji",
    "engineering/platform/infrastructure/observability",
    "service://internal.cluster.local/v1/telemetry/events",
]

TRICKY_KEYS = [
    "id",
    "name",
    "true",
    "null",
    "a.b",
    "k with space",
    "0numeric",
    "__proto__",
    "nested",
    "items",
    "meta",
    "tags",
    "desc",
]


def gen_value(rng: random.Random, depth: int) -> Any:
    if depth <= 0:
        kind = rng.randint(0, 4)
    else:
        kind = rng.randint(0, 7)

    if kind == 0:
        return None
    if kind == 1:
        return rng.choice([True, False])
    if kind == 2:
        return rng.choice([0, 1, -1, 42, -99999, 10**9, 3.14159, -0.25, 1.5])
    if kind == 3 or kind == 4:
        return rng.choice(TRICKY_STRINGS)
    if kind == 5:
        # Random array (sometimes uniform/sparse/hybrid object array)
        mode = rng.randint(0, 2)
        if mode == 0:
            return [gen_value(rng, depth - 1) for _ in range(rng.randint(0, 5))]
        cols = rng.sample(["id", "name", "status", "dept", "score", "note"], k=rng.randint(2, 5))
        rows = []
        for idx in range(rng.randint(2, 5)):
            row: dict[str, Any] = {"id": idx + 1}
            for c in cols:
                if c == "id" or rng.random() < 0.75:
                    row[c] = gen_value(rng, 0 if mode == 1 else depth - 1)
            rows.append(row)
        return rows
    # Object
    keys = rng.sample(TRICKY_KEYS, k=rng.randint(0, 6))
    return {k: gen_value(rng, depth - 1) for k in keys}


class TestTautRoundtripFuzz(unittest.TestCase):
    def test_1500_seeded_roundtrip_cases(self) -> None:
        rng = random.Random(20261213)
        for i in range(1500):
            val = gen_value(rng, depth=3)
            taut_text = stringify(val)
            reparsed = parse_core(taut_text)
            if not strict_json_equal(reparsed, val):
                self.fail(f"Roundtrip mismatch at case #{i}\nOrig: {val!r}\nTAUT:\n{taut_text}\nGot:  {reparsed!r}")
            # Canonical idempotence
            self.assertEqual(stringify(reparsed), taut_text, f"Canonical idempotence failed at case #{i}")

    def test_no_intern_roundtrip(self) -> None:
        rng = random.Random(4242)
        for i in range(200):
            val = gen_value(rng, depth=2)
            taut_text = stringify(val, intern=False)
            self.assertNotIn("\n$", "\n" + taut_text)
            reparsed = parse_core(taut_text)
            self.assertTrue(strict_json_equal(reparsed, val), f"no-intern mismatch at #{i}")


if __name__ == "__main__":
    unittest.main()
