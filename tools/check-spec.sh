#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
lib=$(cd "${ANTT_ROOT:?Set ANTT_ROOT to the upstream antt directory}/lib" && pwd)
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
mkdir "$tmp/src"
cp engine/specs/Lib.antt "$tmp/src/Lib.antt"
node -e '
  const std = process.argv[1];
  console.log(JSON.stringify({
    name: "proofline",
    mounts: { std, native: std + "/native", text: std + "/native-text" },
    "native-extensions": ["nat", "char", "string"]
  }));
' "$lib" > "$tmp/antt-project.json"
"${ANTT_BIN:-antt}" check "$tmp/src"
