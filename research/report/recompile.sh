#!/bin/bash
set -euo pipefail
exec docker run --rm --init -i --pull=never --platform linux/amd64 --network none \
  --memory 3g --cpus 1 --read-only --tmpfs /tmp:rw,size=512m --cap-drop ALL \
  --security-opt no-new-privileges --user "$(id -u):$(id -g)" \
  --mount "type=bind,source=${ORIGIN_BUILD:?},target=/work" \
  --mount "type=bind,source=${PROOFLINE_TOOLCHAIN:?},target=/release,readonly" \
  debian:bookworm-slim bash -s <<'LINUX'
set -euo pipefail
cd /work/upstream/rattle
source bootstrap/steps.sh
unset RUN_UNDER
stage=build/stage2
compiler=/release/bin/rattle
for crate in compiler/proving/proof-terms:proof_terms compiler/proving/prover compiler/cli/rattle; do
  for action in interface codegen-interface object; do
    echo "$crate $action"
    source_step "$compiler" "$stage" "$crate" "$action"
  done
done
[[ $(find "$stage" -name '*.object' | wc -l) == 209 ]]
mkdir -p /tmp/check
step "$compiler" /tmp/check rattle imports "$stage"/*.object
cmp "$stage/rattle.imports" /tmp/check/rattle.imports
link "$compiler" "$stage" rattle --image /work/image
"$stage/rattle" --help >/dev/null
sha256sum "$stage/rattle" /work/image
LINUX
