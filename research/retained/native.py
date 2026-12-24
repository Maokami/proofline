"""Test the pinned facade from Apple silicon, locally or in an isolated Linux container."""

import argparse
import json
import os
from pathlib import Path
import subprocess
import tempfile

from check import FACADE, HERE, PIN

CRATES = ("antt-elab", "antt-meter", "antt-native", "antt-process-sys", "antt-terms", "antt-text")
TESTS = ("linking", "checked_folders")
TOOLCHAIN = "rustup/toolchains/nightly-2026-08-15-aarch64-apple-darwin"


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


def prepare(work, linux):
    base = os.environ["CHECKER_BUILD"] if linux else os.environ.get("ANTT_HOME", "~/.local/share/rattle-lsp")
    install = Path(base).expanduser().resolve()
    tool = (work if linux else install) / TOOLCHAIN / "bin"
    for name in ("cargo", "tmp", "source"):
        (work / name).mkdir()
    for name in ("rustup" if linux else "target", "cargo/registry"):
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

    return source, env, originals


def build_linux(work):
    source, env, _ = prepare(work, True)
    # rust-lld looks beside the host tools for LLVM on this macOS nightly.
    lib = work / TOOLCHAIN / "lib"
    llvm = lib / "rustlib/aarch64-apple-darwin/lib/libLLVM.dylib"
    if not llvm.exists():
        llvm.symlink_to(lib / "libLLVM.dylib")
    target = "x86_64-unknown-linux-musl"
    env.update(CARGO_TARGET_X86_64_UNKNOWN_LINUX_MUSL_LINKER="rust-lld",
               RUSTFLAGS="-Clink-arg=--build-id=sha1", CARGO_INCREMENTAL="0",
               CARGO_PROFILE_TEST_OPT_LEVEL="0", CARGO_PROFILE_TEST_DEBUG="0",
               CARGO_PROFILE_TEST_STRIP="none")
    args = [work / TOOLCHAIN / "bin/cargo", "test", "--locked", "--offline", "-j1", "-p", "antt-facade",
            "--target", target, "--no-run", "--message-format=json-render-diagnostics"]
    for suite in TESTS:
        args.extend(["--test", suite])
    result = subprocess.run(args, cwd=source / "antt", env=env, stdout=subprocess.PIPE, check=True)
    tests = work / "tests"
    tests.mkdir()
    for line in result.stdout.splitlines():
        event = json.loads(line)
        if event.get("reason") == "compiler-artifact" and event.get("executable"):
            name = event["target"]["name"]
            if name in TESTS:
                os.link(event["executable"], tests / name)
    if any(not (tests / name).is_file() for name in TESTS):
        raise RuntimeError("missing Linux test binary")


def run_linux(work):
    failures = []
    for suite in TESTS:
        result = subprocess.run([
            "docker", "run", "--rm", "--init", "--pull=never", "--platform=linux/amd64",
            "--memory=3g", "--cpus=1", "--network=none", "--read-only", "--cap-drop=ALL",
            "--security-opt=no-new-privileges", "--user", f"{os.getuid()}:{os.getgid()}",
            "--tmpfs", "/tmp:rw,size=512m", "--env", "RUST_MIN_STACK=16777216",
            "--mount", f"type=bind,source={work / 'tests'},target=/tests,readonly",
            "debian:bookworm-slim", "/tests/" + suite, "--test-threads=1",
        ])
        if result.returncode:
            failures.append(f"{suite} ({result.returncode})")
    if failures:
        raise SystemExit(", ".join(failures))


def run(work, full):
    source, env, originals = prepare(work, False)
    patch = HERE / "inputs.patch"
    tool = Path(env["RUSTC"]).parent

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
    modes = parser.add_mutually_exclusive_group()
    modes.add_argument("--linux", action="store_true", help="cross-build and run both patched suites in Docker")
    modes.add_argument("--full", action="store_true", help="include both full suites and the unpatched cache control")
    args = parser.parse_args()
    with tempfile.TemporaryDirectory(dir=HERE) as directory:
        if args.linux:
            build_linux(Path(directory))
            run_linux(Path(directory))
        else:
            run(Path(directory), args.full)
