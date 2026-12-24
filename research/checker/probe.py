"""Fresh Rattle trials using three configurations and identical read-only inputs."""
import argparse
import hashlib
import json
import math
import os
from pathlib import Path
import re
import shutil
import subprocess
import tempfile

HERE = Path(__file__).resolve().parent
PIN = "3237c1496bb7566637d2bacf51c67d8c984d4e56"
EXAMPLES = {
    "vec": ("app", "impl-Node-sum", "Nodes.antt", "overflow_add-total", ["vec"]),
    "separate": ("c", "main", "Lib.antt", "overflow_add-result", ["a", "b"]),
}
TIMER = r'''
timed() {
  local code=0
  if [[ $toolchain == /work/profile && ${TRACE:-0} == 1 ]]; then
    export SIDEFANG_PHASES=1
  fi
  local start=$EPOCHREALTIME
  if [[ $TRACE == 1 && $CLI == 1 ]]; then
    "$tool" "$@" >/tmp/cli.tsv || code=$?
  else
    "$tool" "$@" || code=$?
  fi
  local stop=$EPOCHREALTIME
  printf 'elapsed\t%s\t%s\t%s\n' "$start" "$stop" "$(cat /sys/fs/cgroup/memory.peak)" >&3
  if [[ ${TRACE:-0} == 1 ]]; then cat /tmp/sidefang-phases.tsv >&3; fi
  if [[ $TRACE == 1 && $CLI == 1 ]]; then cat /tmp/cli.tsv >&3; fi
  return "$code"
}
timed theorem '''


def fixture(build, folder, example):
    crate, prefix, file, field, deps = EXAMPLES[example]
    source = build / "upstream/rattle/tests/programs" / example
    graph = folder / "graph"
    graph.mkdir()
    previous = ""
    for name in [*deps, crate]:
        shutil.copytree(source / name, folder / ("app" if name == crate else "deps/" + name))
        (graph / name).write_text(previous)
        previous = name + "\n"
    path = folder / "app/proofs" / file
    edited, count = re.subn(rf"({field} = λ known\.)[^;]+;", r"\1 ?target;", path.read_text())
    if count != 1:
        raise ValueError(field)
    path.write_text(edited)
    return [crate, prefix, "remaining", *deps]


def parse(raw, trace, cli=False):
    head, *rows = raw.decode("ascii").splitlines()
    tag, start, stop, peak = head.split("\t")
    if tag != "elapsed" or bool(rows) != trace:
        raise ValueError("unexpected timing stream")
    elapsed_ms = (float(stop) - float(start)) * 1000
    if not math.isfinite(elapsed_ms) or elapsed_ms <= 0 or int(peak) < 0:
        raise ValueError("invalid elapsed time or memory peak")
    result = {"ms": round(elapsed_ms, 3), "container_peak": int(peak)}
    if not trace:
        return result
    sessions, current, spans = [], {}, {}
    for row in rows:
        parts = row.split("\t")
        if parts[0] == "cli":
            _, name, ns = parts
            if not cli or name in spans or int(ns) < 0 or current:
                raise ValueError(row)
            spans[name] = int(ns)
            continue
        if parts[0] == "end":
            coordinator, elapsed, cpu = parts[1:]
            if "coordinator" not in current.get(coordinator, {}):
                raise ValueError("missing coordinator")
            for unit, measured in [("wall_ns", elapsed), ("cpu_ns", cpu)]:
                if sum(item[unit] for item in current[coordinator].values()) != int(measured):
                    raise ValueError("nested timing mismatch")
            sessions.append({"coordinator": coordinator, "threads": current})
            current = {}
            continue
        if spans:
            raise ValueError("unexpected session after CLI timings")
        tid, phase, calls, wall, cpu = parts
        thread = current.setdefault(tid, {})
        if phase in thread or int(calls) < 1 or min(int(wall), int(cpu)) < 0:
            raise ValueError(row)
        thread[phase] = {"calls": int(calls), "wall_ns": int(wall), "cpu_ns": int(cpu)}
    if current or not sessions:
        raise ValueError("incomplete timers")
    if cli:
        expected = "start open session mir inputs contracts interfaces authored solve state move prepare check-on assemble theorem render"
        if list(spans) != expected.split():
            raise ValueError(spans)
        checking = sum(p["wall_ns"] for s in sessions for p in s["threads"][s["coordinator"]].values())
        inner = sum(spans[p] for p in "authored solve state move prepare assemble".split())
        if not (checking <= spans["check-on"] <= spans["assemble"] and inner <= spans["theorem"]):
            raise ValueError("inconsistent Rattle clocks")
        result["cli_ns"] = spans
    result["sessions"] = sessions
    return result


def run(build, toolchain, adapter, folder, args, mode, cli):
    trace = mode == "instrumented"
    command = [
        "docker", "run", "--rm", "--init", "--pull=never", "--platform", "linux/amd64",
        "--memory", "3g", "--cpus", "2", "--read-only", "--tmpfs", "/tmp:rw,size=512m",
        "--network", "none", "--cap-drop", "ALL", "--security-opt", "no-new-privileges",
        "--env", f"CLI={int(cli is not None)}",
        "--user", f"{os.getuid()}:{os.getgid()}", "--env", f"TRACE={int(trace)}",
    ]
    compiler = "upstream/rattle/build/stage2/rattle"
    for source, target in [((cli or build) / compiler, "/work/" + compiler), (build / "profile", "/work/profile"),
                           (toolchain, "/release"), (adapter, "/trial.sh"), (folder, "/input")]:
        command += ["--mount", f"type=bind,source={source},target={target},readonly"]
    result = subprocess.run([
        *command, "debian:bookworm-slim", "bash", "-c", 'exec bash /trial.sh "$@" 3>&1',
        "trial", "/release" if mode == "release" else "/work/profile", "/input", *args,
    ], capture_output=True, timeout=300)
    log = result.stderr
    if result.returncode != 1 or b"this hole needs" not in log or b"?target" not in log or not log.endswith(b"found 1 error\n"):
        raise RuntimeError((mode, result.returncode, log[-2000:]))
    return log, parse(result.stdout, trace, cli is not None)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--rounds", type=int, choices=range(1, 11), default=1)
    parser.add_argument("--cli", action="store_true")
    args = parser.parse_args()
    cli = Path(os.environ["CHECKER_CLI"]).resolve() if args.cli else None
    build = Path(os.environ["CHECKER_BUILD"]).resolve()
    release = Path(os.environ["PROOFLINE_TOOLCHAIN"]).resolve()
    if (release / "UPSTREAM_COMMIT").read_text().strip() != PIN:
        raise ValueError("wrong toolchain")
    text = (HERE.parents[1] / "tools/proof-trial.sh").read_text()
    marker = '"$tool" theorem '
    if text.count(marker) != 1:
        raise ValueError("unknown adapter")
    with tempfile.TemporaryDirectory(dir=cli or build) as temp:
        root = Path(temp)
        adapter = root / "trial.sh"
        adapter.write_text(text.replace(marker, TIMER))
        for example in EXAMPLES:
            folder = root / example
            folder.mkdir()
            params = fixture(build, folder, example)
            control = None
            for i in range(args.rounds):
                for mode in ["release", "development", "instrumented"]:
                    log, timing = run(build, release, adapter, folder, params, mode, cli)
                    if control is not None and control != log:
                        raise ValueError((example, mode, control, log))
                    control = log
                    print(json.dumps(dict(example=example, mode=mode, round=i+1,
                        diagnostic_sha256=hashlib.sha256(log).hexdigest(), **timing)), flush=True)


if __name__ == "__main__":
    main()
