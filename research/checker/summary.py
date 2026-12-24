"""Summarize one capture. Raw JSONL keeps individual thread IDs within each process."""
from collections import Counter
import json
import sys


def breakdown(report):
    spans = report["cli_ns"].copy()
    total = report["ms"] * 1e6
    coordinator = sum(p["wall_ns"] for s in report["sessions"]
                      for p in s["threads"][s["coordinator"]].values())
    outer = "start open session mir inputs contracts interfaces theorem render"
    inner = "authored solve state move prepare assemble"
    spans["shell-other"] = total - sum(spans[k] for k in outer.split())
    spans["theorem-other"] = spans.pop("theorem") - sum(spans[k] for k in inner.split())
    spans["assemble-other"] = spans.pop("assemble") - spans["check-on"]
    spans["check-on-other"] = spans.pop("check-on") - coordinator
    spans["coordinator"] = coordinator
    return spans


def summarize(report):
    if "cli_ns" in report:
        for phase, ns in breakdown(report).items():
            print(report["example"], report["round"], "elapsed", phase, "-",
                  round(ns / 1e6, 3), "-", sep="\t")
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
