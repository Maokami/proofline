#!/usr/bin/env bash
# One JSON object per observation. Nothing here changes the installed reader.
set -euo pipefail
cd "$(dirname "$0")/../.."
pin=3237c1496bb7566637d2bacf51c67d8c984d4e56
tool=${PROOFLINE_TOOLCHAIN:?}
[[ $(cat "$tool/UPSTREAM_COMMIT") == "$pin" ]]
dir=$(mktemp -d)
trap 'rm -rf -- "$dir"' EXIT
p=rattle/compiler/proving/proof-terms/tests/examples/closures/inferred
git -C "${RATTLE_ROOT:?}" archive "$pin" "$p" rattle/tests/programs/by_hand/block |
  tar -xf - -C "$dir"
export PROOFLINE_EXPORT=0
linux() {
  docker run --rm -i --platform linux/amd64 --pull=never --network none --read-only \
    --tmpfs /tmp:rw,size=512m --cap-drop ALL --security-opt no-new-privileges \
    --user "$(id -u):$(id -g)" --memory=3g --cpus=2 -e XDG_CACHE_HOME=/tmp \
    -v "$tool:/release:ro" -v "$PWD/research/report:/probe:ro" debian:bookworm-slim "$@"
}
code=0
linux /release/bin/rattle-run --unproved --threads 2 --build-only -o /tmp/link /probe/link.rt \
  </dev/null >"$dir/link" 2>&1 || code=$?
cat "$dir/link" >&2
[[ $code == 1 ]] && grep -Eq 'nothing named .proof_terms. is in scope' "$dir/link" || exit 1

observe() {
  local name=$1 prefix=$2 code=0
  tools/run-proof-trial.sh "$tool" "$dir/$name" "$name" "$prefix" generated \
    >"$dir/rows" 2>"$dir/log" || code=$?
  if [[ $code != 1 ]]; then cat "$dir/log" >&2; exit 1; fi
  node dist/tools/report-probe.js "$name" "$prefix" "$dir/log" "$dir/rows"
  cp "$dir/log" "$dir/$name-$prefix.log"
}
mkdir -p "$dir/block" "$dir/inferred" "$dir/shared/app/src"
cp -R "$dir/rattle/tests/programs/by_hand/block" "$dir/block/app"
cp -R "$dir/$p" "$dir/inferred/app"
cp research/report/shared.rt "$dir/shared/app/src/lib.rt"
observe block first_zero
observe inferred successor
observe shared first
observe shared second
cmp "$dir/shared-first.log" "$dir/shared-second.log"

# Replay an unlocated diagnostic through the same reader, separately from the trials.
cat >"$dir/log" <<'LOG'
error: `derived` has goals that proofs/ doesn't answer
goal without_source : True

found 1 error
LOG
linux /release/goal-reader <"$dir/log" >"$dir/rows"
node dist/tools/report-probe.js replay derived "$dir/log" "$dir/rows"
