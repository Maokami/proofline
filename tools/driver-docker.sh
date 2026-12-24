#!/usr/bin/env bash
set -eo pipefail
binary=${SIDEFANG_LINUX_BINARY-${PROOFLINE_LINUX_BINARY-}}
: "${binary:?Set SIDEFANG_LINUX_BINARY to the absolute path of sidefang-driver}"
[[ "$binary" = /* && -x "$binary" && -f "$binary" ]] || exit 1
extra=()
library=$(dirname "$binary")/stdlib
if [[ -d "$library" ]]; then
  extra+=(--mount "type=bind,source=$library,target=/stdlib,readonly" --env PROOFLINE_STDLIB=/stdlib)
fi
exec docker run --init --rm --interactive --pull=never --platform linux/amd64 \
  --network none --read-only --cap-drop ALL --security-opt no-new-privileges \
  --mount "type=bind,source=$binary,target=/sidefang-driver,readonly" \
  "${extra[@]}" --user 65534:65534 debian:bookworm-slim /sidefang-driver "$@"
