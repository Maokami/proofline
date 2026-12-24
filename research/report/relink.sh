#!/bin/bash
# Reuse a private, pinned checker build. Never patch its sources or the upstream checkout.
set -euo pipefail
here=$(cd "$(dirname "$0")" && pwd -P)
pin=3237c1496bb7566637d2bacf51c67d8c984d4e56
base=${CHECKER_BUILD:?}/upstream/rattle/build
work=${ORIGIN_BUILD:?}
[[ $work == /* && $base == /* && ! -e "$work/upstream" ]]
[[ $(cat "${PROOFLINE_TOOLCHAIN:?}/UPSTREAM_COMMIT") == "$pin" ]]
mkdir -p "$work/upstream/rattle/build"
source_dir=$work/upstream/rattle
git -C "${RATTLE_ROOT:?}" archive "$pin" rattle | tar -xf - -C "$work/upstream"
git -C "$work/upstream" init -q
for patch in early-hook producer companions; do
  git -C "$work/upstream" apply "$here/$patch.patch"
done
test -s "$source_dir/compiler/proving/proof-terms/src/terms/text/origins.rt"
if [[ $(uname -s) == Darwin ]]; then
  cp -cR "$base/stage2" "$base/compiler" "$source_dir/build/"
else
  cp -R --reflink=auto "$base/stage2" "$base/compiler" "$source_dir/build/"
fi
cp "$base/cargo/x86_64-unknown-linux-musl/release/image" "$work/image"
bash "$here/recompile.sh"
