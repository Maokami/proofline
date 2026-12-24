#!/usr/bin/env bash
set -euo pipefail
target=${1:?Supply a toolchain directory}
check=(sha256sum)
if ! command -v sha256sum >/dev/null; then check=(shasum -a 256); fi

verify() (
  cd "$1"
  echo '2fca13862308af29da7403563449af779faec383fdfec92e26cd302d97b0baac  SHA256SUMS' | "${check[@]}" -c -
  "${check[@]}" -c SHA256SUMS > /dev/null
  echo 'f33002fbf311d44a0c1d4df229dbcbed5bdb06e401a992fb12f615fdc35747e0  bin/rattle' | "${check[@]}" -c -
)

if [[ -e "$target" ]]; then
  verify "$target"
else
  mkdir -p "$(dirname "$target")"
  tmp=$(mktemp -d "$target.XXXXXXXX")
  trap 'rm -rf -- "$tmp"' EXIT
  (
    cd "$tmp"
    curl --retry 3 -fsSL https://github.com/Maokami/proofline/releases/download/toolchain-3237c1496-r1/rattle-x86_64-linux.tar.zst -o release.tar.zst
    echo '332b0b95bfcb7c9764b8ab82b4f20e74a85a52ba9257b7a12e04c54744e3a342  release.tar.zst' | "${check[@]}" -c -
    mkdir release
    zstd -dc release.tar.zst | tar -xf - -C release --strip-components 1
    verify release
  )
  mv "$tmp/release" "$target"
fi
