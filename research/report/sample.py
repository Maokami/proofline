"""Capture local observations from pinned, isolated, read-only fixture trials."""
import argparse
from hashlib import sha256
import json
import os
import re
from pathlib import Path
import shutil
import subprocess
import tempfile

from origins import PIN, require, decode

HERE = Path(__file__).resolve().parent
COMPILER = Path("upstream/rattle/build/stage2/rattle")
CASES = {
    "vec": ("app", "impl-Node-sum", "tests/programs/vec/app"),
    "separate": ("a", "max", "tests/programs/separate/a"),
    "macros": ("macros", "double_of_next", "tests/programs/macros"),
    "probe": ("probe", "repeat", None),
    "block": ("block", "first_zero", "tests/programs/by_hand/block"),
    "inferred": ("inferred", "successor", "compiler/proving/proof-terms/tests/examples/closures/inferred"),
    "first": ("shared", "first", None),
    "second": ("shared", "second", None),
}
# Keep stderr byte-for-byte comparable. FD 3 receives only the stream and a timer trailer.
CALL = r'''
if [[ $CAPTURE == 1 ]]; then export SIDEFANG_ORIGINS_V2="$prefix"; fi
measure() {
  local start=$EPOCHREALTIME code=0
  "$tool" "$@" >&3 || code=$?
  printf 'elapsed\t%s\t%s\n' "$start" "$EPOCHREALTIME" >&3
  return "$code"
}
measure theorem '''


def digest(path):
    h = sha256()
    with path.open("rb") as file:
        for chunk in iter(lambda: file.read(1024 * 1024), b""):
            h.update(chunk)
    return h.hexdigest()


def tree(path):
    h = sha256()
    for p in sorted(path.rglob("*")):
        if p.is_symlink():
            value = "link:" + os.readlink(p)
        elif p.is_file():
            value = digest(p)
        else:
            continue
        h.update(f"{p.relative_to(path)}\0{value}\0".encode())
    return h.hexdigest()


def inputs(work, checker, release, adapter):
    # The private profile links back into the pinned release for these standard inputs.
    root = release / "toolchain/root"
    standard = {p: tree(root / p) for p in ("antt", "logic", "external")}
    for p in (root / "bazel-out/k8-fastbuild/bin/library").glob("*/*.rti"):
        standard[str(p.relative_to(root))] = digest(p)
    standard["logic.hashes"] = digest(root / "bazel-out/k8-fastbuild/bin/bazel/logic.hashes")
    return {"host": "linux/amd64", "producer": digest(work / COMPILER),
            "control": digest(checker / COMPILER), "image": digest(work / "image"),
            "adapter": digest(adapter), "profile": tree(checker / "profile"),
            "args": digest(release / "toolchain/steps/theorem.args"), "standard": standard}


def fixture(work, folder, case, mode):
    crate, owner, path = CASES[case]
    source = work / "upstream/rattle"
    app = folder / "app"
    if path:
        shutil.copytree(source / path, app)
    elif case == "probe":
        shutil.copytree(HERE.parents[1] / "test/corpus/operation-links-v1", app)
    else:
        (app / "src").mkdir(parents=True)
        shutil.copyfile(HERE / "shared.rt", app / "src/lib.rt")
    deps = []
    if case == "vec":
        deps.append("vec")
        shutil.copytree(source / "tests/programs/vec/vec", folder / "deps/vec")
        (folder / "graph").mkdir()
        (folder / "graph/vec").write_text("")
        (folder / "graph/app").write_text("vec\n")
    return [crate, owner, mode, *deps]


def run(binary, profile, release, adapter, folder, params, capture, *, interactive=False):
    command = [
        "docker", "run", "--rm", "--init", "--pull=never", "--platform", "linux/amd64",
        "--memory", "3g", "--cpus", "1", "--read-only", "--tmpfs", "/tmp:rw,size=512m",
        "--network", "none", "--cap-drop", "ALL", "--security-opt", "no-new-privileges",
        "--user", f"{os.getuid()}:{os.getgid()}", "--env", f"CAPTURE={int(capture)}",
    ]
    for src, dst in [(binary, "/work/" + str(COMPILER)), (profile, "/work/profile"),
                     (release, "/release"), (adapter, "/trial.sh"), (folder, "/input")]:
        command.extend(["--mount", f"type=bind,source={src},target={dst},readonly"])
    invocation = ["bash", "-c", 'exec bash /trial.sh "$@" 3>&1', "trial", "/work/profile", "/input", *params]
    if interactive:
        # Limit each trial inside the container even if the caller disconnects.
        result = run_interactive(command, invocation)
    else:
        result = subprocess.run([*command, "debian:bookworm-slim", *invocation],
                                capture_output=True, timeout=300)
    wire, marker, timer = result.stdout.rpartition(b"elapsed\t")
    require(marker and result.returncode in (0, 1), repr(result.stderr[-1600:]))
    start, stop = timer.split(b"\t")
    require(capture or not wire, "unexpected control output")
    return (result.returncode, result.stderr), wire, round((float(stop) - float(start)) * 1000, 3)


def run_interactive(command, invocation):
    with tempfile.TemporaryDirectory() as folder:
        receipt = Path(folder) / "cid"
        try:
            return subprocess.run([*command, "--cidfile", str(receipt), "debian:bookworm-slim",
                                   "timeout", "--kill-after=5", "120", *invocation],
                                  capture_output=True, timeout=130)
        except (subprocess.TimeoutExpired, SystemExit, KeyboardInterrupt):
            # The Docker client can exit before the one container it started.
            if receipt.is_file():
                container = receipt.read_text().strip()
                if re.fullmatch(r"[0-9a-f]{64}", container):
                    subprocess.run(["docker", "kill", container], timeout=5, capture_output=True)
            raise


def unchanged(before, after):
    require(before == after, "changed inputs, discard the entire observation")


def prepare_adapter(adapter):
    text = (HERE.parents[1] / "tools/proof-trial.sh").read_text()
    marker = '"$tool" theorem '
    require(text.count(marker) == 1, "unknown adapter")
    adapter.write_text(text.replace(marker, CALL))


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--case", choices=CASES, action="append")
    parser.add_argument("--mode", choices=["generated", "remaining"], default="generated")
    args = parser.parse_args()
    work, checker, release = [Path(os.environ[var]).resolve() for var in (
        "ORIGIN_BUILD", "CHECKER_BUILD", "PROOFLINE_TOOLCHAIN")]
    require((release / "UPSTREAM_COMMIT").read_text().strip() == PIN, "wrong release")
    profile = checker / "profile"
    require(os.readlink(profile / "bin/rattle") == "/work/" + str(COMPILER), "unexpected compiler")
    require((profile / "toolchain/root/bazel-out/k8-fastbuild/bin/library/std/std.contracts").stat().st_size,
            "incomplete profile")
    with tempfile.TemporaryDirectory(dir=work) as temp:
        root = Path(temp)
        adapter = root / "trial.sh"
        prepare_adapter(adapter)
        initial = inputs(work, checker, release, adapter)
        captures = []
        for case in args.case or CASES:
            folder = root / case
            params = fixture(work, folder, case, args.mode)
            snapshot = tree(folder)
            timings = {}
            for version, base in [("control", checker), ("disabled", work), ("enabled", work)]:
                log, wire, times = run(base / COMPILER, profile, release, adapter, folder,
                                       params, version == "enabled")
                timings[version] = times
                if version == "control":
                    control = log
                require(log == control, f"{version} diagnostic mismatch: {log[1][-800:]!r}")
            report = decode(wire, *params[:2])
            unchanged(snapshot, tree(folder))
            report.update(inputs=initial, snapshot=snapshot, args=params, theoremMs=timings,
                          exit=log[0], stderr=sha256(log[1]).hexdigest(), stream=sha256(wire).hexdigest())
            print(case, args.mode, len(report["goals"]), len(wire), timings, flush=True)
            captures.append((case + "-" + args.mode, wire, report))
        unchanged(initial, inputs(work, checker, release, adapter))
        output = work / "samples"
        output.mkdir(exist_ok=True)
        for name, wire, report in captures:
            (output / (name + ".tsv")).write_bytes(wire)
            (output / (name + ".json")).write_text(json.dumps(report, ensure_ascii=False) + "\n")


if __name__ == "__main__":
    main()
