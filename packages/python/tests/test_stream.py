from __future__ import annotations

import unittest

from taut_format import StreamRecord, TautStreamParser, dumps, loads


class TestTautStreamParser(unittest.TestCase):
    def test_incremental_row_emission_and_completion(self) -> None:
        emitted: list[StreamRecord] = []
        stream = TautStreamParser(on_record=emitted.append, retain_buffer=False)

        stream.push('$a9f2 "engineering/platform/infrastructure"\n')
        stream.push("@users[id name dept]\n1 Ali")
        self.assertEqual(len(emitted), 0)
        self.assertFalse(stream.is_complete)

        stream.push("ce $a9f2\n2 Bob ~\n")
        self.assertEqual(len(emitted), 2)
        self.assertEqual(emitted[0].section, "users")
        self.assertEqual(
            emitted[0].value,
            {"id": 1, "name": "Alice", "dept": "engineering/platform/infrastructure"},
        )
        self.assertEqual(emitted[1].value, {"id": 2, "name": "Bob"})

        stream.push("@.\n")
        self.assertTrue(stream.is_complete)
        res = stream.finish()
        self.assertFalse(res.truncated)
        self.assertEqual(stream.record_count, 2)

    def test_snapshot_and_reset_with_retained_buffer(self) -> None:
        stream = TautStreamParser()
        stream.push("@users[id name]\n1 Alice\n2 Bob\n")
        snap = stream.snapshot()
        self.assertTrue(snap.truncated)
        self.assertEqual(snap.active_section, "users")
        self.assertEqual(snap.value, {"users": [{"id": 1, "name": "Alice"}, {"id": 2, "name": "Bob"}]})

        stream.push("@.\n")
        final = stream.finish()
        self.assertFalse(final.truncated)
        self.assertIsNone(final.error)

        stream.reset()
        self.assertFalse(stream.is_complete)
        self.assertEqual(stream.record_count, 0)

    def test_hybrid_table_resume_streaming(self) -> None:
        emitted: list[StreamRecord] = []
        stream = TautStreamParser(on_record=emitted.append, retain_buffer=False)
        doc = (
            "@items[id name]\n"
            "1 Alpha\n"
            "@items[.]\n"
            "extra true\n"
            "@items[+]\n"
            "2 Beta\n"
            "@.\n"
        )
        stream.push(doc)
        self.assertTrue(stream.is_complete)
        self.assertEqual(len(emitted), 2)
        self.assertEqual(emitted[0].value, {"id": 1, "name": "Alpha"})
        self.assertEqual(emitted[1].value, {"id": 2, "name": "Beta"})

    def test_json_module_aliases(self) -> None:
        obj = {"a": 1, "b": ["x", True, None]}
        encoded = dumps(obj)
        self.assertEqual(loads(encoded), obj)


if __name__ == "__main__":
    unittest.main()
