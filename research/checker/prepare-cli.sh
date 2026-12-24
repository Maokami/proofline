#!/bin/bash
set -euo pipefail
source_root=${CHECKER_BUILD:?}/upstream/rattle
dest=${CHECKER_CLI:?}/upstream/rattle
mkdir "$CHECKER_CLI/upstream"
mkdir -p "$dest/build"
cp -c -R -p "$source_root/build/stage2" "$source_root/build/compiler" "$dest/build"
cp -c -R -p "$source_root/compiler" "$source_root/bootstrap" "$source_root/bazel" "$source_root/library" "$dest"
cp -c "$source_root/build/cargo/x86_64-unknown-linux-musl/release/image" "$CHECKER_CLI/image"
python3 -B "$(dirname "$0")/cli.py"
