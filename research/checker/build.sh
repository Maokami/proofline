#!/bin/bash
# A development compiler, not a release or a self-hosting bootstrap.
set -euo pipefail
cd "$(dirname "$0")"
pin=3237c1496bb7566637d2bacf51c67d8c984d4e56
[[ $(cat "${PROOFLINE_TOOLCHAIN:?}/UPSTREAM_COMMIT") == "$pin" ]]
[[ ${CHECKER_BUILD:?} == /* && ! -e "$CHECKER_BUILD/upstream" ]]
mkdir -p "$CHECKER_BUILD"/{upstream,tmp}
export TMPDIR=$CHECKER_BUILD/tmp
git -C "${RATTLE_ROOT:?}" archive "$pin" rattle antt x86-model | tar -xf - -C "$CHECKER_BUILD/upstream"
(
  cd "$CHECKER_BUILD/upstream/rattle"
  "${ANTT_BIN:?}" nf --whole --no-cache compiler/backend/abi/tables/assembly/src/Print.antt text > "$CHECKER_BUILD/assembly.nf"
)
bash linux.sh /probe/objects.sh
python3 instrument.py
bash image.sh
bash linux.sh /probe/link.sh
