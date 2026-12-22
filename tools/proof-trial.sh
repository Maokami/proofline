#!/usr/bin/env bash
# Run in the pinned Linux toolchain with a read-only source snapshot.
set -euo pipefail
exec >&2
export LC_ALL=C
shopt -s globstar nullglob

fail() { echo "proof-trial: $*" >&2; exit 2; }
(( $# >= 5 )) || fail "expected TOOLCHAIN SNAPSHOT CRATE PREFIX MODE [DEPENDENCIES...]"
toolchain=$(realpath -e "$1")
snapshot=$(realpath -e "$2")
crate=$3 prefix=$4 mode=$5
shift 5
[[ $mode == generated || $mode == remaining || $mode == verify ]] || fail "invalid mode"
[[ -n $prefix && $prefix != -* ]] || fail "invalid function prefix"
declare -A seen=()
for name in "$crate" "$@"; do
  [[ $name =~ ^[a-zA-Z_][a-zA-Z0-9_]*$ ]] || fail "invalid crate name"
  [[ ! ${seen[$name]+present} ]] || fail "duplicate crate $name"
  seen[$name]=1
done

tool=$toolchain/bin/rattle
tmp=$(mktemp -d /tmp/proofline.XXXXXXXX)
trap 'rm -rf -- "$tmp"' EXIT
cd "$toolchain/toolchain/root"

# Reuse the pinned step's logic hashes, library paths and standard contracts.
mapfile -t raw < "$toolchain/toolchain/steps/theorem.args"
base=()
interfaces=()
libraries=
for ((i=0; i<${#raw[@]}; i++)); do
  case ${raw[i]} in
    theorem|--crate-name|@NAME@|--output|@OUT@.theorem|@EXTRA@|@ROOT@) ;;
    --threads) base+=(--threads 2); i=$((i+1)) ;;
    --contracts)
      i=$((i+1))
      base+=(--contracts "${raw[i]}")
      [[ ${raw[i]} =~ ^bazel-out/k8-fastbuild/bin/library/([a-zA-Z_][a-zA-Z0-9_]*)/ ]] ||
        fail "unexpected toolchain contract path"
      library=${BASH_REMATCH[1]}
      [[ ${raw[i]} == "bazel-out/k8-fastbuild/bin/library/$library/$library.contracts" ]] ||
        fail "unexpected toolchain contract name"
      [[ ! ${seen[$library]+present} ]] || fail "reserved library name $library"
      libraries=${libraries:+$libraries,}$library
      ;;
    --interface)
      i=$((i+1))
      interfaces+=(--interface "${raw[i]}")
      base+=(--interface "${raw[i]}")
      ;;
    *) base+=("${raw[i]}") ;;
  esac
done

# Matches read_by_contracts and antt_name in upstream bazel/proofs.bzl.
collect_specs() {
  local dir=$1 flag=$2 file
  specs=()
  for file in "$dir"/specs/**/*.antt; do
    specs+=("$flag" "${file#"$dir/specs/"}=$file")
  done
  for file in "$dir"/lemmas/**/*.antt; do
    specs+=("$flag" "Lemmas/${file#"$dir/lemmas/"}=$file")
  done
  for file in "$dir"/proofs/Impls.antt "$dir"/proofs/Impls/**/*.antt; do
    [[ -f $file ]] || continue
    specs+=("$flag" "../${file#"$dir/"}=$file")
  done
}

for name in "$@"; do
  dep=$snapshot/deps/$name
  src=$dep/src/lib.rt
  [[ -f $src ]] || fail "missing library source for $name"
  "$tool" interface --crate-name "$name" --output "$tmp/$name.rti" "${interfaces[@]}" "$src"
  collect_specs "$dep" --antt
  # As in upstream bazel/proofs.bzl, these contracts are supplied to every
  # step directly. Do not re-export them through each dependency's .below.
  "$tool" contracts --library-crates "$libraries" --crate-name "$name" --output "$tmp/$name.contracts" \
    "${base[@]}" "${specs[@]}" "$src"
  interfaces+=(--interface "$tmp/$name.rti")
  base+=(--interface "$tmp/$name.rti" --contracts "$tmp/$name.contracts")
done

app=$snapshot/app
roots=("$app"/src/{lib,main}.rt)
src=
for root in "${roots[@]}"; do
  [[ -f $root ]] || continue
  [[ -z $src ]] || fail "ambiguous active crate source"
  src=$root
done
[[ -n $src ]] || fail "missing active crate source"
collect_specs "$app" --spec
extra=("${specs[@]}")
for file in "$app"/proofs/**/*.antt; do
  path=${file#"$app/proofs/"}
  if [[ $mode != generated || $path == Invariants.antt || $path == Invariants/* ]]; then
    extra+=(--antt "$path=$file")
  fi
done

selection=()
if [[ $mode != verify ]]; then
  selection=(--trial --only "$prefix" --no-callees)
fi
"$tool" theorem --crate-name "$crate" --output "$tmp/$crate.theorem" \
  "${base[@]}" "${extra[@]}" "${selection[@]}" "$src"
if [[ $mode == verify && ! -s $tmp/$crate.theorem ]]; then
  fail "the compiler produced no crate theorem"
fi
