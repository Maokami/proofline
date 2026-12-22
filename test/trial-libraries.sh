#!/usr/bin/env bash
set -euo pipefail
toolchain=${1:?Expected the pinned Linux toolchain}
reject_shadow() {
  local reserved=$1 output code=0
  shift
  output=$(bash tools/proof-trial.sh "$toolchain" "$PWD" "$@" 2>&1) || code=$?
  if [[ $code != 2 || $output != "proof-trial: reserved library name $reserved" ]]; then
    echo "Expected a name collision for $reserved, got $code $output" >&2
    exit 1
  fi
}
reject_shadow core core f generated
reject_shadow std app crate verify std
