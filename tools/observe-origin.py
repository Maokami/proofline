"""Compare one private development trial with its control, outside the verifier."""
from hashlib import sha256
import json
import os
from pathlib import Path
import signal
import sys
import tempfile
from time import monotonic

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "research/report"))
from origins import PIN, decode, require
from sample import COMPILER, digest, inputs, prepare_adapter, run, unchanged


def fingerprint(folder):
    value = sha256()
    for path in sorted(folder.rglob("*"), key=lambda p: p.relative_to(folder).as_posix()):
        require(not path.is_symlink(), "unexpected link in snapshot")
        if path.is_file():
            value.update(f"{path.relative_to(folder).as_posix()}\0{digest(path)}\0".encode())
    return value.hexdigest()


def observe(work, checker, release, folder, params, field):
    require((release / "UPSTREAM_COMMIT").read_text().strip() == PIN, "unexpected release")
    profile = checker / "profile"
    require(os.readlink(profile / "bin/rattle") == "/work/" + str(COMPILER), "unexpected compiler")
    require(params[2] in ("generated", "remaining"), "trial only")
    start = monotonic()
    snapshot = fingerprint(folder)
    with tempfile.TemporaryDirectory() as temp:
        adapter = Path(temp) / "trial.sh"
        prepare_adapter(adapter)
        before = inputs(work, checker, release, adapter)
        require(before["control"] != before["producer"], "missing control")
        control, _, control_ms = run(checker / COMPILER, profile, release, adapter, folder,
                                     params, False, interactive=True)
        log, wire, producer_ms = run(work / COMPILER, profile, release, adapter, folder,
                                     params, True, interactive=True)
        unchanged(control, log)
        report = decode(wire, *params[:2])
        unchanged(before, inputs(work, checker, release, adapter))
        unchanged(snapshot, fingerprint(folder))
    matches = [g for g in report["goals"] if g["name"] == field]
    require(len(matches) <= 1, "ambiguous field")
    selected = matches[0] if matches else None
    if selected:
        # The decoder has checked all reachable nodes. Keep the complete DAG
        # in the research capture, and pass only display data to the panel.
        nodes = selected.pop("nodes")
        selected["nodeCount"] = len(nodes)
    return {
        "schema": report["schema"], "pin": report["pin"], "scope": report["scope"],
        "selection": report["selection"], "coverage": report["coverage"],
        "args": params, "snapshot": snapshot,
        "timing": {"control": control_ms, "producer": producer_ms,
                   "total": round((monotonic() - start) * 1000, 3)},
        "host": before["host"], "avx512": report["avx512"], "compiler": before["producer"],
        "inputs": sha256(json.dumps(before, sort_keys=True).encode()).hexdigest(),
        "stream": sha256(wire).hexdigest(), "files": report["files"], "goal": selected,
    }


def cancel(*_):
    # I/O helpers can silently retry InterruptedError. Cancellation must unwind.
    raise SystemExit(143)


if __name__ == "__main__":
    signal.signal(signal.SIGTERM, cancel)
    work, checker, release, folder, field, *args = sys.argv[1:]
    print(json.dumps(observe(*(Path(p).resolve() for p in (work, checker, release, folder)),
                             args, field), ensure_ascii=False))
