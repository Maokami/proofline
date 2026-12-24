#!/usr/bin/env bash
set -euo pipefail
exec docker run --init --rm --pull=never --platform linux/amd64 --network none \
  --read-only --cap-drop ALL --security-opt no-new-privileges --interactive \
  --user "$(id -u):$(id -g)" --memory=256m --cpus=1 \
  --mount "type=bind,source=$1/field-reader,target=/field-reader,readonly" \
  debian:bookworm-slim /field-reader < "$2"
