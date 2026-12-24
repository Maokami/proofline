"""Build proof_terms and prover MIR for the early hook or complete origin patches.

Set RATTLE_ROOT to a local upstream Git checkout, PROOFLINE_TOOLCHAIN to the
installed release and PROOFLINE_LISTING to listing.rt from tools/build-driver.sh.
Requires a local linux/amd64 debian:bookworm-slim image.
"""

import argparse
from hashlib import sha256
import os
from pathlib import Path
import re
import shutil
import subprocess
from tempfile import TemporaryDirectory

PIN = "3237c1496bb7566637d2bacf51c67d8c984d4e56"
ROOT = Path(os.environ["RATTLE_ROOT"]).resolve()
TOOL = Path(os.environ["PROOFLINE_TOOLCHAIN"]).resolve()
LISTING = Path(os.environ["PROOFLINE_LISTING"]).resolve()
PATCH = Path(__file__).with_name("early-hook.patch").resolve()
GIT = ["git", "-C", ROOT]
crates = {}


def require_hash(path, expected):
    if sha256(path.read_bytes()).hexdigest() != expected:
        raise ValueError(f"unexpected content in {path}")


def visit(label):
    # Only the literal deps lists at this pin, excluding rust_deps and tests.
    folder, _, explicit = label.partition(":")
    name = explicit or folder.split("/")[-1]
    if folder.startswith("library/") or name in crates:
        return name
    build = subprocess.check_output(
        [*GIT, "show", f"{PIN}:rattle/{folder}/BUILD.bazel"], text=True
    )
    rule = build.split(f'name = "{name}"')[1].split("\n)")[0]
    deps = re.search(r"^    deps\s*=\s*\[([^\]]*)\]", rule, re.M)
    if not deps:
        raise ValueError(f"missing deps for {label}")
    inputs = [visit(dep) for dep in re.findall(r'"//([^"]+)"', deps[1])]
    crates[name] = (folder, inputs)
    return name


def extract(source, files):
    if files:
        data = subprocess.check_output([*GIT, "archive", PIN, *files])
        subprocess.run(["tar", "-xf", "-"], cwd=source, input=data, check=True)


CHECK = r"""
set -euo pipefail
source /release/toolchain/steps/layout
while read -r name folder deps; do
    args=(--crate-name "$name" --threads 2 --library-crates "$LIBRARY")
    seen=,
    for dep in ${DEPS//,/ } $deps; do
        [[ "$seen" == *",$dep,"* ]] && continue
        seen+="$dep,"
        file="/tmp/$dep.rti"
        if [[ ",$LIBRARY," == *",$dep,"* ]]; then
            file="/release/toolchain/root/$BIN/library/$dep/$dep.rti"
        fi
        args+=(--interface "$file" --codegen-interface "${file%.rti}.rtc")
    done
    src="/source/rattle/$folder/src/lib.rt"
    /release/bin/rattle interface "${args[@]}" --output "/tmp/$name.rti" \
        --codegen-output "/tmp/$name.rtc" "$src"
    if [[ "$name" == proof_terms || "$name" == prover ]]; then
        /release/bin/rattle mir "${args[@]}" --output "/tmp/$name.rtm" "$src"
        test -s "/tmp/$name.rtm"
        wc -c "/tmp/$name.rtm"
    fi
done < /source/crates
# Detect silent skips when a temporary directory is inside another Git worktree.
grep -aFq 'proof_terms::Observation' /tmp/proof_terms.rtm
grep -aFq 'generator-default' /tmp/prover.rtm
"""


def check(source, producer):
    visit("compiler/proving/proof-terms:proof_terms")
    visit("compiler/proving/prover")
    extract(source, [f"rattle/{folder}/src" for name, (folder, _) in crates.items()
                     if name != "table_listings"])
    # Some source files are symlinks to shared definitions outside their crate.
    extract(source, [p.resolve().relative_to(source) for p in source.rglob("*")
                     if p.is_symlink() and not p.exists()])
    listings = source / "rattle" / crates["table_listings"][0] / "src"
    listings.mkdir(parents=True)
    shutil.copyfile(LISTING, listings / "lib.rt")
    patches = [PATCH]
    if producer:
        extract(source, ["rattle/compiler/cli/rattle/src"])
        patches.extend(PATCH.with_name(name + ".patch") for name in ("producer", "companions"))
    subprocess.run(["git", "init", "-q"], cwd=source, check=True)
    for patch in patches:
        subprocess.run(["git", "apply", "--whitespace=error", patch], cwd=source, check=True)
    with (source / "crates").open("w") as out:
        for name, (folder, deps) in crates.items():
            print(name, folder, *deps, file=out)
    print(f"Checking {len(crates)} interfaces and two MIR outputs", flush=True)
    subprocess.run([
        "docker", "run", "--rm", "-i", "--pull=never", "--platform", "linux/amd64",
        "--network", "none", "--read-only", "--tmpfs", "/tmp:rw,size=512m",
        "--cap-drop", "ALL", "--security-opt", "no-new-privileges",
        "--user", f"{os.getuid()}:{os.getgid()}", "--memory=3g", "--cpus=2",
        "-v", f"{TOOL}:/release:ro", "-v", f"{source}:/source:ro",
        "debian:bookworm-slim", "timeout", "180", "bash", "-s"
    ], input=CHECK + ("grep -aFq 'SIDEFANG_ORIGINS_V2' /tmp/proof_terms.rtm\n" if producer else ""),
        text=True, check=True)


if __name__ == "__main__":
    if (TOOL / "UPSTREAM_COMMIT").read_text().strip() != PIN:
        raise ValueError("wrong toolchain revision")
    require_hash(TOOL / "bin/rattle", "f33002fbf311d44a0c1d4df229dbcbed5bdb06e401a992fb12f615fdc35747e0")
    require_hash(LISTING, "2a5acb1debb093a7256479eb12e43102df1d85501e24e9b339b794a7b73a36c5")
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--producer", action="store_true", help="also apply and check the v2 hooks")
    args = parser.parse_args()
    with TemporaryDirectory() as directory:
        check(Path(directory).resolve(), args.producer)
