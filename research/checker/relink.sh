#!/bin/bash
set -euo pipefail
[[ -f ${CHECKER_CLI:?}/image && ! "$CHECKER_CLI" -ef "${CHECKER_BUILD:?}" ]]
grep -q SIDEFANG_PHASES "$CHECKER_CLI/upstream/rattle/compiler/cli/rattle/src/proofs.rt"
docker run --rm --init --pull=never --platform linux/amd64 --network none -i \
  --memory 3g --cpus 2 --read-only --tmpfs /tmp:rw,size=512m --cap-drop ALL \
  --security-opt no-new-privileges --user "$(id -u):$(id -g)" \
  --mount "type=bind,source=${CHECKER_CLI:?},target=/cli" \
  --mount "type=bind,source=${PROOFLINE_TOOLCHAIN:?},target=/release,readonly" \
  debian:bookworm-slim bash -s <<'LINUX'
set -euo pipefail
cd /cli/upstream/rattle
source bootstrap/steps.sh
unset RUN_UNDER
compiler=/release/bin/rattle
stage=build/stage2
for crate in compiler/proving/prover compiler/cli/rattle; do
  for action in interface codegen-interface object; do
    echo "$crate $action"
    source_step "$compiler" "$stage" "$crate" "$action"
  done
done
[[ $(find "$stage" -name '*.object' | wc -l) == 209 ]]
step "$compiler" /tmp rattle imports "$stage"/*.object
cmp "$stage/rattle.imports" /tmp/rattle.imports
link "$compiler" "$stage" rattle --image /cli/image
"$stage/rattle" --help >/dev/null
sha256sum "$stage/rattle" /cli/image
LINUX
