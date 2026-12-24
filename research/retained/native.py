"""Run the two facade test suites on Apple silicon using an existing offline AnTT installation."""

import argparse
import os
from pathlib import Path
import subprocess
import tempfile

from check import FACADE, HERE, PIN

CRATES = ("antt-elab", "antt-meter", "antt-native", "antt-process-sys", "antt-terms", "antt-text")
TESTS = ("linking", "checked_folders")


def register(antt):
    # Only this export gains a Cargo package. The original facade uses Bazel.
    folder = antt / "crates/antt-facade"
    folder.mkdir()
    path = "../../../" + FACADE
    manifest = [
        '[package]', 'name = "antt-facade"', 'edition.workspace = true',
        'publish.workspace = true', 'autotests = false', '',
        '[lib]', f'path = "{path}/src/lib.rs"', '', '[dependencies]',
    ]
    for crate in CRATES:
        manifest.append(f'{crate} = {{ path = "../{crate}" }}')
    for name in TESTS:
        manifest.extend(['', '[[test]]', f'name = "{name}"', f'path = "{path}/tests/{name}.rs"'])
    (folder / "Cargo.toml").write_text("\n".join(manifest) + "\n")

    lock = antt / "Cargo.lock"
    text = lock.read_text()
    marker = '[[package]]\nname = "antt-formats"'
    if text.count(marker) != 1:
        raise ValueError("unexpected AnTT lockfile")
    deps = "".join(f' "{crate}",\n' for crate in CRATES)
    package = '[[package]]\nname = "antt-facade"\nversion = "0.0.0"\ndependencies = [\n' + deps + ']\n\n'
    lock.write_text(text.replace(marker, package + marker))


def run(work, full):
    install = Path(os.environ.get("ANTT_HOME", "~/.local/share/rattle-lsp")).expanduser().resolve()
    tool = install / "rustup/toolchains/nightly-2026-08-15-aarch64-apple-darwin/bin"
    for name in ("cargo", "tmp", "source"):
        (work / name).mkdir()
    for name in ("target", "cargo/registry"):
        subprocess.run(["cp", "-c", "-R", "-p", install / name, work / name], check=True)

    source = work / "source"
    args = ["git", "-C", os.environ["RATTLE_ROOT"], "archive", PIN, FACADE,
            "antt/crates", "antt/kernels", "antt/lib", "antt/tools/agda2antt", "antt/third_party",
            "antt/Cargo.toml", "antt/Cargo.lock", "antt/rust-toolchain.toml"]
    subprocess.run(["tar", "-xf", "-"], input=subprocess.check_output(args), cwd=source, check=True)
    subprocess.run(["git", "init", "-q"], cwd=source, check=True)
    patch = HERE / "inputs.patch"
    originals = {source / s[6:]: (source / s[6:]).read_bytes()
                 for s in patch.read_text().splitlines() if s.startswith("+++ b/")}
    subprocess.run(["git", "apply", "--whitespace=error", patch], cwd=source, check=True)
    register(source / "antt")
    env = dict(os.environ, PATH=f"{tool}:{os.environ['PATH']}", RUSTC=str(tool / "rustc"),
               RUSTDOC=str(tool / "rustdoc"), CARGO_HOME=str(work / "cargo"),
               CARGO_TARGET_DIR=str(work / "target"), TMPDIR=str(work / "tmp"), CARGO_NET_OFFLINE="true")

    def test(suite, *filters):
        command = [tool / "cargo", "test", "--locked", "--offline", "-j1", "-p", "antt-facade",
                   "--test", suite, "--", *filters, "--test-threads=1"]
        return subprocess.run(command, cwd=source / "antt", env=env).returncode

    failures = []
    for suite in TESTS:
        code = test(suite) if full else test(suite, "frozen_")
        if code:
            failures.append(f"patched {suite} ({code})")
    if full:
        print("Unpatched control, same Cargo target, fresh fixture", flush=True)
        subprocess.run(["git", "apply", "--reverse", patch], cwd=source, check=True)
        if not all(path.read_bytes() == data for path, data in originals.items()):
            raise ValueError("control differs from pinned source")
        code = test("checked_folders", "the_cache_has_the_hashes_and_the_built_in_modules", "--exact")
        if code:
            failures.append(f"unpatched cache control ({code})")
    if failures:
        raise SystemExit(", ".join(failures))


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--full", action="store_true", help="include both full suites and the unpatched cache control")
    args = parser.parse_args()
    with tempfile.TemporaryDirectory(dir=HERE) as directory:
        run(Path(directory), args.full)
