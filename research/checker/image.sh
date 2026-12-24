#!/bin/bash
set -euo pipefail
cd "${CHECKER_BUILD:?}/upstream/rattle"
musl=x86_64-unknown-linux-musl
workspace=build/cargo/image
export CARGO_TARGET_DIR="$PWD/build/cargo" RUSTUP_TOOLCHAIN=nightly-2026-08-15
export CARGO_TARGET_X86_64_UNKNOWN_LINUX_MUSL_LINKER=rust-lld
export CARGO_PROFILE_RELEASE_LTO=false CARGO_PROFILE_RELEASE_CODEGEN_UNITS=16
export CARGO_BUILD_JOBS=1 CARGO_INCREMENTAL=0
RUSTFLAGS=$(grep -o -- '-C[^"]*' bazel/rust.bzl | xargs)
export RUSTFLAGS
cd "$workspace"
cargo rustc --offline --release --target "$musl" --bin image -- -Lnative=. -Clink-arg=--build-id=sha1
