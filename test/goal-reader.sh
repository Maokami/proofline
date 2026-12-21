#!/usr/bin/env bash
set -euo pipefail
result=$("$1" <<'INPUT'
error: `choose` has goals that proofs/ doesn't answer
   --> /input/app/src/lib.rt:100:1
    |
100 | fn choose()
    | ^
    -- the contract of `choose`, from its body:
      earlier : Type
    -- the goals of `choose`:
      join : { branch :
      | inl way
        left : True
      | inr way
        right : True
      }
    goal first, line 101 : True
      -- no longer known: join
    goal second, line 102 : True
INPUT
)
diff -u <(tail -n 3 <<<"$result") - <<'EXPECTED'
goal	101	first	True
fact	join : { branch : | inl way left : True | inr way right : True }
goal	102	second	True
EXPECTED
