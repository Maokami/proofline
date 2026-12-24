#!/bin/bash
set -euo pipefail
cd /work/upstream/rattle
# shellcheck source=/dev/null
source bootstrap/steps.sh
unset RUN_UNDER
: "${workspace:?}" "${image:?}"
require_same_crates "$workspace/Cargo.lock"
link /release/bin/rattle build/stage2 rattle --image "$image"
build/stage2/rattle --help >/dev/null
