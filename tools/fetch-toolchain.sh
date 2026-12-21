#!/usr/bin/env bash
set -euo pipefail
target=${1:?Supply a toolchain directory}
check=(sha256sum)
if ! command -v sha256sum >/dev/null; then check=(shasum -a 256); fi

if [[ -e "$target" ]]; then
  cd "$target"
  echo '2fca13862308af29da7403563449af779faec383fdfec92e26cd302d97b0baac  SHA256SUMS' | "${check[@]}" -c -
  "${check[@]}" -c SHA256SUMS > /dev/null
else
  mkdir -p "$(dirname "$target")"
  tmp=$(mktemp -d "$target.XXXXXXXX")
  trap 'rm -rf -- "$tmp"' EXIT
  (
    cd "$tmp"
    curl --retry 3 -fsSL https://github.com/mikamika06/rattleup/releases/download/rattle-3237c1496/rattle-x86_64-linux.tar.zst -o release.tar.zst
    echo '71fce15c5c67b74e81a5236d9e5d1a3018adb6ad7244cd82bafa6cd810b3d78f  release.tar.zst' | "${check[@]}" -c -
    mkdir release
    zstd -dc release.tar.zst | tar -xf - -C release --strip-components 1
    echo 'f33002fbf311d44a0c1d4df229dbcbed5bdb06e401a992fb12f615fdc35747e0  release/bin/rattle' | "${check[@]}" -c -
  )
  mv "$tmp/release" "$target"
fi
