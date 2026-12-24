"""Compare three successful pinned Rattle trials with AnTT's printed field terms."""

import argparse
from base64 import b64decode
import json
import os
from pathlib import Path
import re
from subprocess import check_output
from tempfile import TemporaryDirectory

HERE = Path(__file__).resolve().parent
MODULE = "Rattle-app-crate-proofs.Nodes"
STEPS = [
    "original\t0\tok", "repeat\t0\tok", "declaration\t1\t65:39",
    "isolated\t1\t70:45", "fresh\t1\t70:45", "repaired\t0\tok", "restored\t0\tok",
    "surplus\t0\tok", "missing\t1\t71:45",
]
HELPERS = {
    "original": "with_this_child", "repaired": "with_test_child",
    "restored": "with_this_child", "surplus": "with_this_child",
}
EXPECTED = {
    "loop-index-init": 0, "at-requires": 0, "sum-requires": 1, "sum-smaller": 0,
    "overflow_add-total": 1, "overflow_add-index": 0, "loop-index-preserved": 2,
    "loop-index-smaller": 0, "returns": 0,
}
CASES = [
    ('(lam this_target (rec (first (lam x (def "a(한)"))) (second (def "b" 𝓁))))',
     "field\tfirst\ndef\tfirst\ta(한)\nfield\tsecond\ndef\tsecond\tb\nend"),
    (r'(lam this_target (rec (one (lam known (value "(def \"decoy\") )))" (def "kept"))))))',
     "field\tone\ndef\tone\tkept\nend"),
    ('(lam this_target (lam known (def "helper")))', "field\t@body\ndef\t@body\thelper\nend"),
    ('(lam this_target (rec (f (x)) (f (y))))', "unsupported"),
    ('(lam this_target (rec (f (x)) (g (def "unsafe))))', "unsupported"),
    ('(lam this_target (rec (a (x)) (b (def "ok")) leftover))', "unsupported"),
    ('(lam this_target (rec (a (x) (def "extra"))))', "unsupported"),
    ('(lam this_target (rec (a (x))))', "field\ta\nend"),
]


def trials():
    rows = check_output(["bash", "tools/bench-check.sh", "--fields"], cwd=HERE.parents[1], text=True)
    expected = {(step, MODULE + ".oantt") for step in HELPERS}
    expected.update((step, MODULE + ".decls.oantt") for step in ("repaired", "restored"))
    artifacts, steps = {}, []
    for row in rows.splitlines():
        kind, rest = row.split("\t", 1)
        if kind == "trial":
            steps.append(rest)
        elif kind == "output":
            step, name, encoded = rest.split("\t")
            expected.remove((step, name))
            artifacts[step, name] = b64decode(encoded, validate=True)
            if not artifacts[step, name]:
                raise ValueError(f"empty {step} artifact")
        else:
            raise ValueError(f"unexpected adapter row {kind}")
    if steps != STEPS or expected:
        raise ValueError((steps, expected))
    return artifacts


def unfold(text, name):
    prefix = f'"{MODULE}.{name}.@unfolding" = '
    term, = [line[len(prefix):] for line in text.splitlines() if line.startswith(prefix)]
    return term


def listings(artifacts, folder):
    printer = [os.environ.get("ANTT_BIN", "antt"), "print"]
    terms, modules = [], {}
    for step, helper in HELPERS.items():
        path = folder / (MODULE + ".oantt")
        path.write_bytes(artifacts[step, path.name])
        data = json.loads(check_output([*printer, "--json", path]))
        if (data["kind"], data["module"], data["format"]) != ("module", MODULE, 98):
            raise ValueError(f"unexpected module for {step}")
        for key in ("holes", "refused_declarations", "skipped_declarations"):
            if data[key] != []:
                raise ValueError(f"{step} contains {key}")
        modules[step] = data
        text = check_output([*printer, path], text=True)
        terms.extend([unfold(text, "impl-Node-sum"), unfold(text, helper)])

    original, surplus = modules["original"], modules["surplus"]
    if original["source"] == surplus["source"] or original["items_sha256"] != surplus["items_sha256"]:
        raise ValueError("expected distinct sources with identical items")
    if terms[:2] != terms[-2:]:
        raise ValueError("the extra tactic input changed a printed unfolding")

    pack = folder / (MODULE + ".decls.oantt")
    pack.write_bytes(artifacts["restored", pack.name])
    records = check_output([*printer, pack], text=True).split("\nrecord ")
    reads = [re.findall(r"^  (scope|interface) +Rattle-app-crate-proofs\.Nodes\.(with_\w+_child) ", r, re.M)
             for r in records if " — impl-Node-sum — " in r.splitlines()[0]]
    if sorted(sorted(r) for r in reads) != [
        [("interface", h), ("scope", h)] for h in sorted(set(HELPERS.values()))
    ]:
        raise ValueError(f"unexpected declaration history {reads}")
    return terms


def project(terms, build):
    tool = Path(os.environ["PROOFLINE_TOOLCHAIN"]).resolve()
    output = check_output([
        "docker", "run", "--rm", "-i", "--platform", "linux/amd64", "--pull=never",
        "--cpus", "2", "--memory", "3g", "--network", "none", "--read-only",
        "--user", f"{os.getuid()}:{os.getgid()}", "--cap-drop", "ALL",
        "--security-opt", "no-new-privileges",
        "--mount", f"type=bind,source={tool},target=/release,readonly",
        "--mount", f"type=bind,source={HERE.parents[1] / 'field-reader'},target=/reader,readonly",
        "--mount", f"type=bind,source={build},target=/build", "--env", "XDG_CACHE_HOME=/build",
        "debian:bookworm-slim", "/release/bin/rattle-run", "--proved", "--threads", "2",
        "--name", "proofline_fields", "/reader",
    ], input="".join(t + "\n" for t, _ in CASES) + "".join(t + "\n" for t in terms), text=True)
    controls = "sidefang-fields-v1\n" + "".join(result + "\n" for _, result in CASES)
    if not output.startswith(controls):
        raise ValueError("Rattle reader failed its control cases")
    blocks = output[len(controls):].split("\nend\n")
    if blocks.pop() != "" or len(blocks) != len(terms):
        raise ValueError("expected one complete projection per term")
    return blocks


def compare(blocks):
    result = {}
    for i, (step, helper) in enumerate(HELPERS.items()):
        fields, body = blocks[2 * i:2 * i + 2]
        uses = {}
        current = None
        for row in fields.splitlines():
            kind, label, *names = row.split("\t")
            if kind == "field" and not names and label not in uses:
                current = label
                uses[label] = 0
            elif kind == "def" and label == current and len(names) == 1:
                if names[0] == f"{MODULE}.{helper}":
                    uses[label] += 1
            else:
                raise ValueError(f"invalid field projection in {step}")
        if uses != EXPECTED:
            raise ValueError(f"unexpected uses in {step} {uses}")
        for name in ("sum_from-next", "has_children"):
            if body.splitlines().count(f"def\t@body\tRattle-app-crate-invariants.Trees.{name}") != 1:
                raise ValueError(f"unexpected helper body in {step}")
        if fields.replace(helper, "with_this_child") != blocks[0] or body != blocks[1]:
            raise ValueError(f"definition occurrences changed in {step}")
        result[step] = {helper: uses}
    return result


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--skip-print", action="store_true", help="run trials and reader controls only")
    args = parser.parse_args()
    artifacts = trials()
    with TemporaryDirectory() as work:
        terms = [] if args.skip_print else listings(artifacts, Path(work))
        blocks = project(terms, Path(work))
    print(json.dumps({"trials": STEPS, "controls": len(CASES),
                      "field_uses": compare(blocks) if terms else None}, indent=2))
