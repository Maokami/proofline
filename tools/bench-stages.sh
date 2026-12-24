# shellcheck shell=bash
# Inserted into the disposable adapter by bench-check.sh --stages.
: "${tmp:?}" "${tool:?}" "${crate:?}"
timed() {
  local command=$1 code=0 start end ms
  local log=$tmp/stage.log
  start=$EPOCHREALTIME
  ANTT_CACHE_DEBUG=1 "$tool" "$@" >"$log" 2>&1 || code=$?
  end=$EPOCHREALTIME
  ms=$(awk -v a="$start" -v b="$end" 'BEGIN {printf "%.2f", (b-a)*1000}')
  printf '%s %s %s ms exit=%s peak_bytes=%s log_lines=%s\n' "$crate" "$command" "$ms" "$code" \
    "$(cat /sys/fs/cgroup/memory.peak)" "$(wc -l < "$log")" >&3
  grep 'choosing what is next' "$log" >&3 || true
  if [[ $command == theorem ]]; then
    if [[ $code != 1 ]] || ! grep -q 'this hole needs' "$log" || ! grep -q '^found 1 error$' "$log"; then
      tail -25 "$log"
      fail "missing trial diagnostic"
    fi
  elif (( code != 0 )); then
    tail -25 "$log"
    return "$code"
  fi
}
for flag in --incremental --watch; do
  if "$tool" theorem --trial "$flag" --crate-name "$crate" --output "$tmp/out" /input/app/src/main.rt > "$tmp/reject" 2>&1 ||
     ! grep -Fq "only \`build\` takes" "$tmp/reject"; then
    cat "$tmp/reject"
    fail "unexpected theorem mode"
  fi
  cat "$tmp/reject" >&3
done
for _ in 1 2 3; do timed --help; done
