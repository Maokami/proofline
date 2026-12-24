#!/usr/bin/env bash
set -euo pipefail
toolchain=$1 snapshot=$2
shift 2
exec docker run --init --rm --pull=never --platform linux/amd64 --network none \
  --env PROOFLINE_EXPORT \
  --read-only --tmpfs /tmp:rw,size=512m --cap-drop ALL --security-opt no-new-privileges \
  --user "$(id -u):$(id -g)" --memory=3g --cpus=2 \
  --mount "type=bind,source=$toolchain,target=/opt/rattle,readonly" \
  --mount "type=bind,source=$snapshot,target=/input,readonly" \
  --mount "type=bind,source=$(cd "$(dirname "$0")" && pwd)/proof-trial.sh,target=/trial.sh,readonly" \
  debian:bookworm-slim bash -c '
    if [[ $3 != verify && $(/opt/rattle/goal-reader --protocol </dev/null) != proofline-goals-v2 ]]; then
      echo "Outdated goal reader. Run tools/install-goals.sh" >&2
      exit 2
    fi
    code=0
    bash /trial.sh /opt/rattle /input "$@" 3>&1 >/tmp/log 2>&1 || code=$?
    head -c 262144 /tmp/log >&2
    if [[ $3 == trace ]]; then
      exit "$code"
    elif [[ $3 == verify ]]; then
      if (( code == 0 )); then echo crate-theorem; fi
    else
      /opt/rattle/goal-reader </tmp/log || exit 2
    fi
    exit "$code"
  ' trial "$@"
