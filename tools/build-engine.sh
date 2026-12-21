#!/usr/bin/env bash
set -euo pipefail
root=$(cd "$(dirname "$0")/.." && pwd)
work=${1:?Supply an empty build directory}
mkdir -p "$work"
cd "$work"
curl --retry 3 -fsSL https://github.com/mikamika06/rattleup/releases/download/rattle-3237c1496/rattle-x86_64-linux.tar.zst -o release.tar.zst
echo '71fce15c5c67b74e81a5236d9e5d1a3018adb6ad7244cd82bafa6cd810b3d78f  release.tar.zst' | sha256sum -c -
mkdir release
tar --zstd -xf release.tar.zst -C release --strip-components 1
echo 'f33002fbf311d44a0c1d4df229dbcbed5bdb06e401a992fb12f615fdc35747e0  release/bin/rattle' | sha256sum -c -
release/bin/rattle-run --proved --name proofline --build-only -o proofline "$root/engine"

checkout() {
  git init -q "$1"
  git -C "$1" remote add origin "https://github.com/$2.git"
  if [ "$1" = upstream ]; then
    git -C "$1" sparse-checkout set --no-cone /rattle/library /rattle/compiler/{limits,base,encoding,mir,backend/abi/layout,cli/header,lemmas} /rattle/third_party
  fi
  git -C "$1" fetch --depth 1 --filter=blob:none origin "$3"
  git -C "$1" checkout -q FETCH_HEAD
}
checkout upstream anthropics/rattle 3237c1496bb7566637d2bacf51c67d8c984d4e56
checkout backend mikamika06/rattle-wasm eddf482896cb6552ec5566c951a60f856d181f8c
export TREE=upstream/rattle STAGE=stage RATTLE=release/bin/rattle
backend/scripts/stage.sh release stage
backend/scripts/build-with-rattle.sh tool
backend/scripts/mir.sh mir library
backend/scripts/mir.sh mir proofline "$root/engine/src/main.rt"
tool/rattle-wasm --crate-name proofline --output proofline.wasm mir/{core,os,access,global,alloc,heap,std,proofline}.rtm
node -e 'const m=new WebAssembly.Module(require("fs").readFileSync("proofline.wasm")); console.log(WebAssembly.Module.imports(m),WebAssembly.Module.exports(m))'
node "$root/dist/tools/parity.js" proofline.wasm ./proofline
sha256sum proofline.wasm
