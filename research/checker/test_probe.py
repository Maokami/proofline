"""Tests for timer reconciliation. These numbers are synthetic."""
import unittest

from probe import parse

HEADER = b"elapsed\t0.001\t0.011\t32768\n"
SESSION = (b"ThreadId(1)\tcoordinator\t1\t24\t12\n"
           b"ThreadId(1)\tload-demand\t2\t30\t7\n"
           b"ThreadId(2)\tparse\t1\t40\t39\n"
           b"end\tThreadId(1)\t54\t19\n")
STAGES = ("start open session mir inputs contracts interfaces authored solve state move prepare "
          "check-on assemble theorem render").split()
STAMPS = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 55, 56, 110, 15]
CLI = b"".join(f"cli\t{name}\t{time}\n".encode() for name, time in zip(STAGES, STAMPS))


class TimerTests(unittest.TestCase):
    def test_invalid_measurements_fail_closed(self):
        for report in (HEADER.replace(b"0.011", b"nan"), HEADER.replace(b"0.011", b"0.000"),
                       HEADER.replace(b"32768", b"-1")):
            with self.subTest(report=report), self.assertRaises(ValueError):
                parse(report, False)
        with self.assertRaises(ValueError):
            parse(HEADER + SESSION.replace(b"end\tThreadId(1)", b"end\tThreadId(3)"), True)
        with self.assertRaises(ValueError):
            parse(HEADER + SESSION + CLI + SESSION, True, True)

    def test_workers_are_not_added_to_the_coordinator(self):
        data = parse(HEADER + SESSION, True)
        self.assertEqual(data["ms"], 10)
        self.assertEqual(data["sessions"][0]["threads"]["ThreadId(2)"]["parse"]["cpu_ns"], 39)
        self.assertEqual(parse(HEADER, False), {"ms": 10, "container_peak": 32768})

    def test_reject_partial_duplicate_misnested_and_unrequested_counters(self):
        for report in (SESSION.rsplit(b"end", 1)[0], SESSION.replace(b"54", b"94"),
                       SESSION.replace(b"\t19\n", b"\t18\n"), SESSION.splitlines(True)[0] + SESSION,
                       SESSION.replace(b"coordinator", b"parse"), SESSION + CLI):
            with self.subTest(report=report), self.assertRaises(ValueError):
                parse(HEADER + report, True)
        with self.assertRaises(ValueError):
            parse(HEADER + SESSION, False)

    def test_rattle_stages_must_be_complete_and_contain_the_inner_session(self):
        result = parse(HEADER + SESSION + CLI, True, True)
        self.assertEqual(result["cli_ns"]["check-on"], 55)
        for report in (CLI[:-14], CLI + CLI, CLI.replace(b"55", b"53"), CLI.replace(b"110", b"85")):
            with self.subTest(report=report), self.assertRaises(ValueError):
                parse(HEADER + SESSION + report, True, True)


if __name__ == "__main__":
    unittest.main()
