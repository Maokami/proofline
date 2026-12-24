#!/bin/bash
# Regenerate the artifacts whose AnTT kernel identity is specific to this image.
set -euo pipefail
cd /work/upstream/rattle
# shellcheck source=/dev/null
source bootstrap/steps.sh
unset RUN_UNDER
shopt -s globstar nullglob
tool=$PWD/build/stage2/rattle
out=/work/profile
root=$out/toolchain/root
bin=bazel-out/k8-fastbuild/bin
release=/release/toolchain/root
mkdir -p "$root/$bin/bazel" "$out/bin"
if [[ -f $out/compiler.sha256 ]]; then
  sha256sum --check "$out/compiler.sha256"
else
  [[ ! -d $root/$bin/library && ! -d $root/$bin/bazel/checked_logic ]]
  sha256sum "$tool" > "$out/compiler.sha256"
fi
ln -sfn "$tool" "$out/bin/rattle"
ln -sfn /release/toolchain/steps "$out/toolchain/steps"
for name in antt external logic; do ln -sfn "$release/$name" "$root/$name"; done
ln -sfn "$release/$bin/bazel/logic.hashes" "$root/$bin/bazel/logic.hashes"
cd "$root"
mapfile -t raw < "$out/toolchain/steps/theorem.args"
all=()
for i in "${!raw[@]}"; do
  case ${raw[i]} in
    --logic-hashes|--logic) all+=("${raw[i]}" "${raw[i+1]}") ;;
    --checked-logic) checked=${raw[i+1]} ;;
  esac
done
[[ -n ${checked:-} && ${#all[@]} -gt 4 ]]
if [[ ! -f $checked/libraries ]]; then
  echo 'Checking logic'
  "$tool" logic --threads 2 --crate-name checked_logic --output "$checked" "${all[@]}"
fi
std=$bin/library
src=/work/upstream/rattle
for name in core os access global alloc heap std; do
  echo "Contracts $name"
  dest=$std/$name
  mkdir -p "$dest"
  cmp "$release/$dest/$name.rti" "$src/build/stage2/$name.interface"
  ln -sfn "$release/$dest/$name.rti" "$dest/$name.rti"
  [[ ! -e $dest/complete ]] || continue
  dep_args=()
  specs=()
  libs=()
  while read -r dep; do
    dep=${dep#library/}
    libs+=("$dep")
    [[ $dep == "$name" ]] || dep_args+=(--contracts "$std/$dep/$dep.contracts")
  done < <(cd "$src" && crates "library/$name")
  while read -r dep; do
    dep=${dep#library/}
    dep_args+=(--interface "$std/$dep/$dep.rti")
    if [[ $name == alloc || $name == heap || $name == std ]]; then
      dep_args+=(--codegen-interface "$src/build/stage2/$dep.codegen-interface")
    fi
  done < <(cd "$src" && dependencies "library/$name")
  dir=$src/library/$name
  for file in "$dir"/specs/**/*.antt; do specs+=(--antt "${file#"$dir/specs/"}=$file"); done
  for file in "$dir"/lemmas/**/*.antt; do specs+=(--antt "Lemmas/${file#"$dir/lemmas/"}=$file"); done
  for file in "$dir"/proofs/Impls.antt "$dir"/proofs/Impls/**/*.antt; do
    [[ ! -f $file ]] || specs+=(--antt "../${file#"$dir/"}=$file")
  done
  "$tool" contracts --threads 2 --crate-name "$name" --library-crates "$(IFS=,; echo "${libs[*]}")" \
    --output "$dest/$name.contracts" "${all[@]}" --checked-logic "$checked" \
    "${dep_args[@]}" "${specs[@]}" --untracked "$dir/src/lib.rt"
  touch "$dest/complete"
done
