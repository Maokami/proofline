"""No Docker needed. The synthetic stream exercises framing, not compiler behavior."""
from hashlib import sha256
import json
import tempfile
from pathlib import Path
import unittest

from origins import decode, PIN, SCHEMA
from sample import tree, unchanged
from replay import check

HEADER = f"{SCHEMA}\t{PIN}\tapp\towner\ttrial-no-callees\tfalse\nfile\t0\t/input/app/src/main.rt\n"
GOAL = """goal\t18446744073709551615\towner\treturns\t3\twritten
site\t2\t11\t2\t0\t80\t19
root\t4\t17\ttrue
bind\t3\t22\tx\t6\tα%0A%09%25
bind\t8\t23\tx\t7\tβ
node\t4\tpi\t5\tknown\t6\t7
node\t6\tglobal\tLib\tT
node\t7\tknown\t3\t22\tx
display\tβ
close
"""
FRAME = HEADER + GOAL + "end\t1\n"


def parse(text):
    return decode(text.encode(), "app", "owner")


class TestOrigins(unittest.TestCase):
    def test_structure(self):
        goal, = parse(FRAME)["goals"]
        self.assertEqual(goal["item"], "18446744073709551615")
        self.assertEqual(goal["nodes"][goal["root"]], ["pi", 5, "known", 6, 7])
        self.assertEqual([b["binder"] for b in goal["context"]], [22, 23])
        self.assertEqual(goal["context"][0]["display"], "α\n\t%")
        self.assertEqual(goal["site"], {"raw": [2, 11, 2], "placed": [0, 80, 19]})
        self.assertNotIn("proved", goal)

    def test_missing_origin(self):
        text = FRAME.replace("site\t2\t11\t2\t0\t80\t19\n", "")
        self.assertIsNone(parse(text)["goals"][0]["site"])
        self.assertEqual(parse(HEADER + "end\t0\n")["coverage"], "unobserved")

    def test_reject_partial_wrong_or_duplicate(self):
        malformed = [
            FRAME[:-1], FRAME[:-6], FRAME.replace(GOAL, ""), FRAME + "end\n", FRAME.replace(GOAL, GOAL * 2),
            FRAME.replace(SCHEMA, SCHEMA + ".old"), FRAME.replace(PIN, "mismatch"),
            FRAME.replace("trial-no-callees", "full"), FRAME.replace("app", "other"),
            FRAME.replace("owner", "other", 1), FRAME.replace("owner\treturns", "other\treturns"),
            FRAME.replace("written", "proved"), FRAME.replace("α%0A", "α%0B"),
            FRAME.replace("close", "limit"), FRAME.replace("root\t4", "root\t999"),
            FRAME.replace("node\t7", "node\t6"), FRAME.replace("known\t6", "known\t999"),
            FRAME.replace("bind\t8", "bind\t3"), FRAME.replace("global", "future"),
            FRAME.replace("written", "shared:18446744073709551616:x"),
            FRAME.replace("known\t6", "known\t4"),
            FRAME.replace("display", "node\t9\tunknown-hole\ndisplay"),
        ]
        for example in malformed:
            with self.subTest(example=example), self.assertRaises(ValueError):
                parse(example)

    def test_replay_rejects_mismatched_capture(self):
        with tempfile.TemporaryDirectory() as temp:
            folder = Path(temp)
            wire = folder / "probe-generated.tsv"
            wire.write_bytes(FRAME.encode())
            path = folder / "probe-generated.json"
            inputs = {"producer": "abc"}
            params = ["app", "owner", "generated"]
            report = dict(parse(FRAME), inputs=inputs, snapshot="current", args=params,
                          stream=sha256(wire.read_bytes()).hexdigest(), exit=1, stderr="a" * 64,
                          theoremMs={"control": 1.5, "enabled": 2, "disabled": 1})
            path.write_text(json.dumps(report))
            args = (folder, "probe-generated", inputs, "current", params)
            self.assertEqual(check(*args), 1)
            for mutation in ({"snapshot": "old"}, {"inputs": {}}, {"args": params[:2]},
                             {"avx512": 0}, {"goals": []}, {"stream": "b" * 64}, {"exit": True}):
                path.write_text(json.dumps(dict(report, **mutation)))
                with self.subTest(mutation=mutation), self.assertRaises(ValueError):
                    check(*args)
            path.write_text(json.dumps(report))
            wire.write_text(FRAME.replace("written", "whole"))
            with self.assertRaises(ValueError):
                check(*args)

    def test_snapshot_includes_dependency_and_path(self):
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp)
            dep = root / "deps/vec/src/lib.rt"
            dep.parent.mkdir(parents=True)
            dep.write_bytes(b"v1")
            initial = tree(root)
            dep.write_bytes(b"v2")
            with self.assertRaises(ValueError):
                unchanged(initial, tree(root))
            dep.write_bytes(b"v1")
            unchanged(initial, tree(root))
            dep.rename(dep.with_name("other.rt"))
            with self.assertRaises(ValueError):
                unchanged(initial, tree(root))


if __name__ == "__main__":
    unittest.main()
