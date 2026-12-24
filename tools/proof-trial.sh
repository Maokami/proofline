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
if [[ $mode == trace ]]; then
  proof=${1:?expected a proof file}
  shift
  [[ $proof =~ ^proofs/([A-Za-z0-9_-]+/)*[A-Za-z0-9_-]+\.antt$ && -f $snapshot/app/$proof ]] ||
    fail "invalid trace source"
  [[ ! -e $snapshot/artifacts && ${PROOFLINE_EXPORT:-0} == 0 ]] || fail "trace needs fresh inputs"
elif [[ $mode != generated && $mode != remaining && $mode != verify ]]; then
  fail "invalid mode"
fi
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

# The pinned library is common to all crates. Each crate sees only its own
# direct local dependencies, whose .contracts.below carries transitive inputs.
direct_inputs() {
  local file=$snapshot/graph/$1 dep
  flags=("${base[@]}")
  deps=("${interfaces[@]}")
  if [[ ! -f $file ]]; then
    (( ${#seen[@]} == 1 )) || fail "missing dependency graph for $1"
    return
  fi
  while IFS= read -r dep; do
    [[ $dep =~ ^[a-zA-Z_][a-zA-Z0-9_]*$ && -s $tmp/$dep.rti && -s $tmp/$dep.contracts ]] ||
      fail "missing direct dependency for $1"
    deps+=(--interface "$tmp/$dep.rti")
    flags+=(--interface "$tmp/$dep.rti" --contracts "$tmp/$dep.contracts")
  done < "$file"
}

artifacts=()
for name in "$@"; do
  artifacts+=("$name.rti" "$name.contracts" "$name.contracts.below")
done
if [[ $mode != verify && -d $snapshot/artifacts ]]; then
  for file in "${artifacts[@]}"; do
    cp "$snapshot/artifacts/$file" "$tmp/$file"
  done
else
  for name in "$@"; do
    dep=$snapshot/deps/$name
    src=$dep/src/lib.rt
    [[ -f $src ]] || fail "missing library source for $name"
    direct_inputs "$name"
    "$tool" interface --crate-name "$name" --output "$tmp/$name.rti" "${deps[@]}" "$src"
    collect_specs "$dep" --antt
    "$tool" contracts --library-crates "$libraries" --crate-name "$name" --output "$tmp/$name.contracts" \
      "${flags[@]}" "${specs[@]}" "$src"
  done
  if [[ $mode != verify && ${PROOFLINE_EXPORT:-} == 1 && $# -gt 0 ]]; then
    bytes=0
    for file in "${artifacts[@]}"; do
      bytes=$((bytes + $(stat -c %s "$tmp/$file")))
    done
    if (( bytes <= 12 * 1024 * 1024 )); then
      for file in "${artifacts[@]}"; do
        printf 'artifact\t%s\t' "$file" >&3
        base64 -w0 "$tmp/$file" >&3
        echo >&3
      done
    fi
  fi
fi
direct_inputs "$crate"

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
  "${flags[@]}" "${extra[@]}" "${selection[@]}" "$src"
if [[ $mode == trace ]]; then
  # Only this invocation's successful trial can supply a module. Ignore declaration history.
  suffix=${proof#proofs/}
  suffix=.${suffix%.antt}
  module=Rattle-$crate-crate-proofs${suffix//\//.}
  module=${module%.Lib}
  artifact=$tmp/$crate.theorem.cache/$module.oantt
  [[ -s $artifact && ! -L $artifact && $(stat -c %s "$artifact") -le 4194304 ]] ||
    fail "missing or oversized proof module"
  printf 'sidefang-trace-v1\t%s\t%s\t%s\t%s\t' "$module" "$prefix" \
    "$(sha256sum < "$snapshot/app/$proof" | cut -d' ' -f1)" \
    "$(sha256sum < "$artifact" | cut -d' ' -f1)" >&3
  base64 -w0 "$artifact" >&3
  echo >&3
fi
if [[ $mode == verify && ! -s $tmp/$crate.theorem ]]; then
  fail "the compiler produced no crate theorem"
fi
