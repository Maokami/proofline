"""Revalidate saved frames against the current pinned fixtures, without running a trial."""
import argparse
from hashlib import sha256
import json
import math
import os
from pathlib import Path
import re
import tempfile

from origins import decode, require, PIN
from sample import CASES, fixture, inputs, prepare_adapter, tree, unchanged


def unique(pairs):
    result = dict(pairs)
    require(len(result) == len(pairs), "duplicate JSON key")
    return result


def canonical(value):
    # Use JSON equality to preserve number vs boolean and normalize integer object keys.
    return json.dumps(json.loads(json.dumps(value, allow_nan=False)), sort_keys=True)


def check(folder, name, current, snapshot, params):
    stream = folder / (name + ".tsv")
    report = json.loads((folder / (name + ".json")).read_text(), object_pairs_hook=unique)
    require(isinstance(report, dict), "missing capture envelope")
    wire = stream.read_bytes()
    expected = decode(wire, *params[:2])
    expected.update(inputs=current, snapshot=snapshot, args=params, stream=sha256(wire).hexdigest())
    # Only stderr's digest and elapsed times were retained. They cannot be re-derived here.
    times = report.pop("theoremMs", None)
    require(isinstance(times, dict) and set(times) == {"control", "disabled", "enabled"}
            and all(type(t) in (int, float) and math.isfinite(t) and t >= 0 for t in times.values()),
            "bad timing metadata")
    code = report.pop("exit", None)
    require(type(code) is int and code in (0, 1), "bad exit status")
    stderr = report.pop("stderr", None)
    require(isinstance(stderr, str) and re.fullmatch("[a-f0-9]{64}", stderr), "bad diagnostic digest")
    unchanged(canonical(expected), canonical(report))
    return len(expected["goals"])


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--samples", type=Path)
    parser.add_argument("names", nargs="+", choices=[
        case + "-" + mode for case in CASES for mode in ("generated", "remaining")])
    args = parser.parse_args()
    work, checker, release = [Path(os.environ[var]).resolve() for var in (
        "ORIGIN_BUILD", "CHECKER_BUILD", "PROOFLINE_TOOLCHAIN")]
    require((release / "UPSTREAM_COMMIT").read_text().strip() == PIN, "wrong release")
    folder = args.samples or work / "samples"
    with tempfile.TemporaryDirectory(dir=work) as temp:
        root = Path(temp)
        adapter = root / "trial.sh"
        prepare_adapter(adapter)
        current = inputs(work, checker, release, adapter)
        for name in dict.fromkeys(args.names):
            case, mode = name.rsplit("-", 1)
            params = fixture(work, root / name, case, mode)
            count = check(folder, name, current, tree(root / name), params)
            print(name, count, "ordinary observations match")


if __name__ == "__main__":
    main()
