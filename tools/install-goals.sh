#!/usr/bin/env bash
set -euo pipefail
root=$(cd "$(dirname "$0")/.." && pwd)
target=${1:-${XDG_DATA_HOME:-$HOME/.local/share}/rattle-lsp/toolchains/3237c1496}
docker info >/dev/null
bash "$root/tools/fetch-toolchain.sh" "$target"
target=$(cd "$target" && pwd -P)
out=$(mktemp -d "$target/.build.XXXXXXXX")
trap 'rm -rf -- "$out"' EXIT
docker run --rm --platform linux/amd64 --network none --read-only \
  --cap-drop ALL --security-opt no-new-privileges --user "$(id -u):$(id -g)" \
  --mount "type=bind,source=$target,target=/release,readonly" \
  --mount "type=bind,source=$root/goal-reader,target=/goal-reader,readonly" \
  --mount "type=bind,source=$root/field-reader,target=/field-reader,readonly" \
  --mount "type=bind,source=$out,target=/build" \
  --env XDG_CACHE_HOME=/build debian:bookworm-slim \
  bash -ec '
    /release/bin/rattle-run --proved --threads 2 --name proofline_goals --build-only -o /build/goal-reader /goal-reader
    /release/bin/rattle-run --proved --threads 2 --name sidefang_fields --build-only -o /build/field-reader /field-reader
  '
for reader in goal-reader field-reader; do
  mv "$out/$reader" "$target/$reader"
  echo "Installed $target/$reader"
done
