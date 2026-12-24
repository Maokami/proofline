#!/usr/bin/env bash
set -euo pipefail
root=$(cd "$(dirname "$0")/.." && pwd)
work=${1:?Supply an empty build directory}
mkdir -p "$work"
cd "$work"
bash "$root/tools/fetch-toolchain.sh" "$PWD/release"
release/bin/rattle-run --proved --name proofline_goals --build-only -o "$PWD/release/goal-reader" "$root/goal-reader"
release/bin/rattle-run --proved --name sidefang_fields --build-only -o "$PWD/release/field-reader" "$root/field-reader"
release/bin/rattle-run --proved --name proofline --build-only -o proofline "$root/engine"

checkout() {
  git init -q "$1"
  git -C "$1" remote add origin "https://github.com/$2.git"
  if [ "$1" = upstream ]; then
    git -C "$1" sparse-checkout set --no-cone /rattle/library /rattle/compiler/{limits,base,encoding,mir,backend/abi/layout,cli/header,lemmas} /rattle/third_party
  fi
  git -C "$1" fetch --depth 1 --filter=blob:none origin "$3"
  git -C "$1" checkout -q FETCH_HEAD
  test "$(git -C "$1" rev-parse HEAD)" = "$3"
}
checkout upstream anthropics/rattle 3237c1496bb7566637d2bacf51c67d8c984d4e56
checkout backend kvnloo/rattle-wasm eddf482896cb6552ec5566c951a60f856d181f8c
export TREE=upstream/rattle STAGE=stage RATTLE=release/bin/rattle
backend/scripts/stage.sh release stage
backend/scripts/build-with-rattle.sh tool
backend/scripts/mir.sh mir library
backend/scripts/mir.sh mir proofline "$root/engine/src/main.rt"
tool/rattle-wasm --crate-name proofline --output sidefang.wasm mir/{core,os,access,global,alloc,heap,std,proofline}.rtm
node -e 'const m=new WebAssembly.Module(require("fs").readFileSync("sidefang.wasm")); console.log(WebAssembly.Module.imports(m),WebAssembly.Module.exports(m))'
node "$root/dist/tools/parity.js" sidefang.wasm ./proofline
sha256sum sidefang.wasm
