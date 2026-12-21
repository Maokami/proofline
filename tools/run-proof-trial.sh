#!/usr/bin/env bash
set -euo pipefail
toolchain=$1 snapshot=$2
shift 2
exec docker run --rm --pull=never --platform linux/amd64 --network none \
  --read-only --tmpfs /tmp:rw,size=512m --cap-drop ALL --security-opt no-new-privileges \
  --user "$(id -u):$(id -g)" --memory=3g --cpus=2 \
  --mount "type=bind,source=$toolchain,target=/opt/rattle,readonly" \
  --mount "type=bind,source=$snapshot,target=/input,readonly" \
  --mount "type=bind,source=$(dirname "$0")/proof-trial.sh,target=/trial.sh,readonly" \
  debian:bookworm-slim bash -c '
    code=0
    bash /trial.sh /opt/rattle /input "$@" >/tmp/log 2>&1 || code=$?
    head -c 1600 /tmp/log >&2
    /opt/rattle/goal-reader </tmp/log || exit 2
    exit "$code"
  ' trial "$@"
