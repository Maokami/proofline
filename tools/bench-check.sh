#!/usr/bin/env bash
# Probe the pinned theorem adapter in disposable containers.
set -euo pipefail
cd "$(dirname "$0")"
pin=3237c1496bb7566637d2bacf51c67d8c984d4e56
[[ $(git -C "${RATTLE_ROOT:?}" rev-parse HEAD) == "$pin" ]]
[[ $(cat "${PROOFLINE_TOOLCHAIN:?}/UPSTREAM_COMMIT") == "$pin" ]]
scratch=$(mktemp -d)
trap 'rm -rf -- "$scratch"' EXIT
git -C "$RATTLE_ROOT" archive "$pin" rattle/tests/programs/{vec,separate} \
  rattle/third_party/nomicon/tests/programs/vec/vec/src/lib.rt | tar -xf - -C "$scratch"
cp run-proof-trial.sh "$scratch/"
# Keep the pinned adapter's setup, dependency compilation, and argument selection.
grep -q '^"[$]tool" theorem ' proof-trial.sh
stages=false
fields=false
if [[ ${1:-} == --fields ]]; then
  [[ $# == 1 ]] || exit 2
  fields=true
  set -- vec
fi
if [[ ${1:-} == --stages ]]; then
  stages=true
  shift
  # Insert a timing wrapper before the pinned adapter invokes the CLI.
  sed -e '/^cd "[$]toolchain\/toolchain\/root"$/r bench-stages.sh' \
      -e 's/"[$]tool" /timed /g' proof-trial.sh > "$scratch/proof-trial.sh"
  grep -q '^timed()' "$scratch/proof-trial.sh"
  grep -q '^timed theorem ' "$scratch/proof-trial.sh"
else
  sed '/^"[$]tool" theorem /,$d' proof-trial.sh > "$scratch/proof-trial.sh"
  cat >> "$scratch/proof-trial.sh" <<'PROBE'
[[ $mode == remaining ]]
answer=$(cat /input/answer)
records=()
for file in "${raw[@]}" "$tmp"/*.contracts; do
  if [[ $file == *.contracts ]]; then
    [[ -s $file.records ]] || fail "missing records: $file"
    records+=(--records "$file.records")
  fi
done
for i in "${!extra[@]}"; do
  if [[ ${extra[i]} == "$answer=$app/proofs/$answer" ]]; then
    extra[i]="$answer=$tmp/$answer"
  fi
done
PROBE
  if $fields; then
    cat ../research/fields/trial.sh >> "$scratch/proof-trial.sh"
  else
    cat >> "$scratch/proof-trial.sh" <<'PROBE'
declare -A baseline=()
for variant in control plain records; do
  opts=()
  if [[ $variant == records ]]; then
    opts=("${records[@]}")
  fi
  out=$tmp/$variant.theorem
  steps=(cold hole restored hole restored hole restored)
  if [[ $variant == control ]]; then steps=(hole); fi
  for step in "${steps[@]}"; do
    expected=0
    if [[ $step == hole ]]; then
      cp /input/hole "$tmp/$answer"
      expected=1
    else
      cp "$app/proofs/$answer" "$tmp/$answer"
    fi
    code=0
    start=$EPOCHREALTIME
    "$tool" theorem --crate-name "$crate" --output "$out" \
      "${flags[@]}" "${extra[@]}" "${selection[@]}" "${opts[@]}" "$src" > "$tmp/log" 2>&1 || code=$?
    end=$EPOCHREALTIME
    if [[ $code != "$expected" ]] || { [[ $step == hole ]] && ! grep -q 'this hole needs' "$tmp/log"; }; then
      cat "$tmp/log"
      fail "unexpected $step result"
    fi
    hash=$(sha256sum < "$tmp/log" | cut -d' ' -f1)
    [[ $hash == "${baseline[$code]:-$hash}" ]] || fail "diagnostic mismatch"
    baseline[$code]=$hash
    ms=$(awk -v a="$start" -v b="$end" 'BEGIN {printf "%.2f", (b-a)*1000}')
    printf '%s %s %s %s %s %s %s\n' "$crate" "$variant" "$step" "$ms" \
      "$code" "$hash" "$(du -sk "$out.cache" | cut -f1)" >&3
  done
done
PROBE
  fi
fi
export PROOFLINE_EXPORT=0
if [[ $# == 0 ]]; then set -- vec separate; fi
for example in "$@"; do
  [[ $example == vec || $example == separate ]] || exit 2
  dir="$scratch/rattle/tests/programs/$example"
  input="$scratch/$example"
  mkdir -p "$input/graph" "$input/deps"
  if [[ $example == vec ]]; then
    crate=app prefix=impl-Node-sum answer=Nodes.antt field=overflow_add-total
    deps=(vec)
    echo vec > "$input/graph/app"
    : > "$input/graph/vec"
  else
    crate=c prefix=main answer=Lib.antt field=overflow_add-result
    deps=(a b)
    echo b > "$input/graph/c"
    echo a > "$input/graph/b"
    : > "$input/graph/a"
  fi
  cp -RL "$dir/$crate" "$input/app"
  for dep in "${deps[@]}"; do cp -RL "$dir/$dep" "$input/deps/$dep"; done
  echo "$answer" > "$input/answer"
  node - "$input/app/proofs/$answer" "$field" > "$input/hole" <<'NODE'
const [, , file, field] = process.argv;
const original = require('node:fs').readFileSync(file, 'utf8');
const hole = original.replace(new RegExp('(' + field + ' = λ known\\.)[^;]+;'), '$1 ?target;');
require('node:assert/strict').notEqual(hole, original);
process.stdout.write(hole);
NODE
  if $stages; then cp "$input/hole" "$input/app/proofs/$answer"; fi
  "$scratch/run-proof-trial.sh" "$PROOFLINE_TOOLCHAIN" "$input" "$crate" "$prefix" remaining "${deps[@]}"
done
