#!/usr/bin/env bash
set -eo pipefail
binary=${PROOFLINE_LINUX_BINARY:?Set PROOFLINE_LINUX_BINARY to the absolute path of proofline-driver}
[[ "$binary" = /* && -x "$binary" && -f "$binary" ]] || exit 1
extra=()
library=$(dirname "$binary")/stdlib
if [[ -d "$library" ]]; then
  extra+=(--mount "type=bind,source=$library,target=/stdlib,readonly" --env PROOFLINE_STDLIB=/stdlib)
fi
exec docker run --init --rm --interactive --pull=never --platform linux/amd64 \
  --network none --read-only --cap-drop ALL --security-opt no-new-privileges \
  --mount "type=bind,source=$binary,target=/proofline-driver,readonly" \
  "${extra[@]}" --user 65534:65534 debian:bookworm-slim /proofline-driver "$@"
