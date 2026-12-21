#!/usr/bin/env bash
set -euo pipefail
root=$PWD
cd "$1"
tree=$PWD/upstream/rattle
git -C upstream sparse-checkout disable
cargo build --locked --manifest-path upstream/antt/Cargo.toml -p antt
listing=$tree/compiler/backend/abi/tables/listings
mkdir -p "$listing/src"
{
  cat "$listing/line.rt"
  upstream/antt/target/debug/antt nf --whole --no-cache "$listing/../assembly/src/Print.antt" text | tr -d '"'
} > "$listing/src/lib.rt"
node "$root/dist/tools/driver-build.js" "$PWD/release" "$tree" "$root/driver/src/main.rt" "$PWD/proofline-driver"
chmod +x proofline-driver
printf '1\tsrc/lib.rt\npub fn abc() {}\ncheck\tsrc/lib.rt\n' | ./proofline-driver | tee result
grep -Fx ok result
