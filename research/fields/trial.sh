# shellcheck shell=bash
# Sourced into the disposable Linux adapter after collecting the Rattle inputs.
: "${app:?}" "${tmp:?}" "${tool:?}"
[[ ${crate:?} == app && ${answer:?} == Nodes.antt ]]
: "${flags[0]:?}" "${extra[0]:?}" "${selection[0]:?}" "${records[0]:?}"
original=$app/proofs/$answer
test_file=$tmp/$answer
[[ $(grep -n 'with_this_child' "$original" | cut -d: -f1 | paste -sd,) == 44,48,65,70,76 ]]
for variant in original repeat declaration isolated fresh repaired restored surplus missing; do
  out=$tmp/history.theorem
  expected=
  unresolved=with_this_child
  case $variant in
    original|repeat|restored) cp "$original" "$test_file" ;;
    declaration)
      sed '44,48s/with_this_child/with_test_child/g' "$original" > "$test_file"
      expected=65:39 ;;
    isolated|fresh)
      sed '70!s/with_this_child/with_test_child/g' "$original" > "$test_file"
      expected=70:45
      if [[ $variant == fresh ]]; then out=$tmp/fresh.theorem; fi ;;
    repaired) sed 's/with_this_child/with_test_child/g' "$original" > "$test_file" ;;
    surplus|missing)
      out=$tmp/$variant.theorem
      if [[ $variant == missing ]]; then
        unresolved=missing_child
        expected=71:45
      fi
      sed "71s/omega only (/omega only ($unresolved known.at-sum-requires, /" "$original" > "$test_file"
      grep -Fq "omega only ($unresolved known.at-sum-requires, known.loop-index-test.is" "$test_file" ;;
  esac
  log=$tmp/$variant.log
  code=0
  ANTT_CACHE_DEBUG=1 "$tool" theorem --crate-name "$crate" --output "$out" \
    "${flags[@]}" "${extra[@]}" "${selection[@]}" "${records[@]}" "${src:?}" > "$log" 2>&1 || code=$?
  if [[ $expected ]]; then
    [[ $code == 1 ]]
    grep -Fq "Nodes.antt:$expected" "$log"
    grep -Fq "\`$unresolved\` is not in scope" "$log"
    grep -qx 'found 1 error' "$log"
    sed -n '/^error:/,$p' "$log" > "$tmp/$variant.diagnostic"
    if [[ $variant == fresh ]]; then cmp "$tmp/isolated.diagnostic" "$tmp/fresh.diagnostic"; fi
  elif (( code != 0 )); then
    tail -20 "$log"
    fail "unexpected result for $variant"
  fi
  printf 'trial\t%s\t%s\t%s\n' "$variant" "$code" "${expected:-ok}" >&3
  case $variant in
    original|repaired|restored|surplus)
      for artifact in "$out.cache"/**/Rattle-app-crate-proofs.Nodes{,.decls}.oantt; do
        [[ -f $artifact && $(stat -c %s "$artifact") -le 4194304 ]]
        printf 'output\t%s\t%s\t' "$variant" "${artifact##*/}" >&3
        base64 -w0 "$artifact" >&3
        echo >&3
      done ;;
  esac
done
