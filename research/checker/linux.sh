#!/bin/bash
set -euo pipefail
here=$(cd "$(dirname "$0")" && pwd)
work=${CHECKER_BUILD:?}
mkdir -p "$work/upstream/rattle/build" "$work/profile"
exec docker run --rm --init --pull=never --platform linux/amd64 --network none \
  --memory 3g --cpus 2 --read-only --tmpfs /tmp:rw,size=512m --cap-drop ALL \
  --security-opt no-new-privileges --user "$(id -u):$(id -g)" \
  --mount "type=bind,source=$here,target=/probe,readonly" \
  --mount "type=bind,source=$work/assembly.nf,target=/work/assembly.nf,readonly" \
  --mount "type=bind,source=$work/upstream,target=/work/upstream,readonly" \
  --mount "type=bind,source=$work/upstream/rattle/build,target=/work/upstream/rattle/build" \
  --mount "type=bind,source=$work/profile,target=/work/profile" \
  --mount "type=bind,source=${PROOFLINE_TOOLCHAIN:?},target=/release,readonly" \
  debian:bookworm-slim bash "$@"
