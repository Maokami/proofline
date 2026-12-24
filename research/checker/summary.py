"""Summarize one capture. Raw JSONL keeps individual thread IDs within each process."""
from collections import Counter
import json
import sys


def summarize(report):
    times = {}
    for session in report["sessions"]:
        for thread, phases in session["threads"].items():
            role = "coordinator" if thread == session["coordinator"] else "other"
            for phase, sample in phases.items():
                times.setdefault((role, phase), Counter()).update(sample)
    for (role, phase), total in sorted(times.items()):
        print(report["example"], report["round"], role, phase, total["calls"],
              round(total["wall_ns"] / 1e6, 3), round(total["cpu_ns"] / 1e6, 3), sep="\t")


if __name__ == "__main__":
    print("fixture\tround\trole\tphase\tcalls\twall_ms\tcpu_ms")
    for row in sys.stdin:
        report = json.loads(row)
        if report["mode"] == "instrumented":
            summarize(report)
