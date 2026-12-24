#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
out=dist/pages
tsc -p site/tsconfig.json
cp site/{index.html,style.css,vec.json} docs/brand/{sidefang,social}.png engine/sidefang.wasm LICENSE NOTICE "$out/"
mkdir -p "$out/engine/licenses"
cp -R engine/licenses/. "$out/engine/licenses/"
