#!/bin/bash
# Run inside the private Linux build tree, never in a working checkout.
set -euo pipefail
cd /work/upstream/rattle
# shellcheck source=/dev/null
source bootstrap/steps.sh
unset RUN_UNDER
: "${workspace:?}" "${image:?}"
mkdir -p build/stage2
antt() {
  [[ $* == 'nf --whole --no-cache compiler/backend/abi/tables/assembly/src/Print.antt text' ]]
  cat /work/assembly.nf
}
generate_sources

# Upstream compile_with_prover fans out over all crates. Keep one compiler live.
compiler=/release/bin/rattle
stage=build/stage2
for crate in $(crates compiler/cli/rattle); do
  name "$crate"
  for action in interface codegen-interface object; do
    source_step "$compiler" "$stage" "$crate" "$action"
  done
done
source_step "$compiler" "$stage" compiler/antt shims
step "$compiler" "$stage" rattle imports "$stage"/*.object
lay_out_image
require_plain_files "$stage/antt.shims" "$stage/rattle.imports"
cp "$stage/antt.shims" "$stage/rattle.imports" "$workspace/"
