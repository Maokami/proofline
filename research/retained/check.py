"""Apply and parse the facade experiment on a clean export. No link or execution."""
import os
from pathlib import Path
import subprocess
import tempfile

HERE = Path(__file__).resolve().parent
PIN = "3237c1496bb7566637d2bacf51c67d8c984d4e56"
FACADE = "rattle/compiler/antt-facade"


def check(root):
    data = subprocess.check_output(["git", "-C", root, "archive", PIN, FACADE])
    patch = HERE / "inputs.patch"
    with tempfile.TemporaryDirectory(dir=HERE) as folder:
        subprocess.run(["tar", "-xf", "-"], input=data, cwd=folder, check=True)
        # Avoid inheriting the enclosing Sidefang working tree.
        subprocess.run(["git", "init", "-q"], cwd=folder, check=True)
        subprocess.run(["git", "apply", "--whitespace=error", patch], cwd=folder, check=True)
        files = [s[6:] for s in patch.read_text().splitlines() if s.startswith("+++ b/")]
        for path in files:
            subprocess.run(["rustfmt", "--edition", "2024", "--config", "skip_children=true",
                            "--emit", "stdout", path], cwd=folder, check=True, stdout=subprocess.DEVNULL)
        print(f"{PIN}: applied patch, parsed {len(files)} Rust files (no type check)")


def sizes(release):
    # Read only the two length fields from each installed contract.
    if (release / "UPSTREAM_COMMIT").read_text().strip() != PIN:
        raise ValueError("unexpected toolchain")
    tool = release / "toolchain"
    args = (tool / "steps/theorem.args").read_text().splitlines()
    total = files = 0
    for i, flag in enumerate(args):
        if flag != "--contracts":
            continue
        path = tool / "root" / args[i + 1]
        with path.open("rb") as stream:
            end = stream.seek(-8, 2)
            files += end + 8
            tail = int.from_bytes(stream.read(8), "little")
            if not 64 <= tail <= end:
                raise ValueError(path)
            stream.seek(end - tail + 16)
            head = int(stream.read(16), 16)
            body = tail - 64 - head
            if body < 0:
                raise ValueError(path)
        print(path.name, body)
        total += body
    print(f"Contract files: {files} bytes")
    print(f"Interface bodies: {total} bytes (size estimate only)")


if __name__ == "__main__":
    check(os.environ["RATTLE_ROOT"])
    if "PROOFLINE_TOOLCHAIN" in os.environ:
        sizes(Path(os.environ["PROOFLINE_TOOLCHAIN"]))
