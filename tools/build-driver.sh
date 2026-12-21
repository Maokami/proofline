#!/usr/bin/env bash
set -euo pipefail
root=$PWD
cd "$1"
tree=$PWD/upstream/rattle
git -C upstream sparse-checkout disable
if [[ ! -f listing.rt ]]; then
  cargo build --locked --manifest-path upstream/antt/Cargo.toml -p antt
  listing=$tree/compiler/backend/abi/tables/listings
  {
    cat "$listing/line.rt"
    upstream/antt/target/debug/antt nf --whole --no-cache "$listing/../assembly/src/Print.antt" text | tr -d '"'
  } > listing.tmp
  mv listing.tmp listing.rt
fi
mkdir -p "$tree/compiler/backend/abi/tables/listings/src"
cp listing.rt "$tree/compiler/backend/abi/tables/listings/src/lib.rt"
node "$root/dist/tools/driver-build.js" "$PWD/release" "$tree" "$root/driver/src/main.rt" "$PWD/proofline-driver"
chmod +x proofline-driver
echo 'pub fn value() -> bool { true }' > helper.rt
mkdir -p stdlib
cp -L release/lib/{core,access,alloc,os,std}.{rti,rtc} stdlib/
PROOFLINE_STDLIB="$PWD/stdlib" node "$root/dist/tools/session.js" "$PWD/proofline-driver" "helper=$PWD/helper.rt"
