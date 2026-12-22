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

result=$("$1" <<'INPUT'
error: `add` has goals that its tactic doesn't prove
      -- possible counterexample: before the first goal
      args : { x : ℕ; y : ℕ; }
      ranges : { x : args.x < (2 ^ 8); y : args.y < (2 ^ 8); }
      x : previous
      x : current
    goal overflow_add-result, line 1 : (args.x + args.y) < (2 ^ 8)
      -- change the statement, or bring in a hypothesis that rules out the values shown — `grind_qf`: the goal does not follow.
      -- The hypotheses hold, and the goal fails, where it asks for `Prim.Native.Nat.◌<◌ (Prim.Native.Nat.◌+◌ known.args.x known.args.y) (Prim.Native.Nat.◌^◌ 2 8)`, at `known.args.x` = `199`
      -- `known.args.y` = `57`
      -- no longer known: x, ranges
      -- possible counterexample: after a withdrawal
    goal returns, line 2 : True
      -- `known.args.y` = `42`
      -- unrelated advice
    if a goal is false, fix the code, its contract or an invariant
      -- possible counterexample: after the diagnostic
INPUT
)
diff -u <(printf '%s\n' "$result") - <<'EXPECTED'
owner	error: `add` has goals that its tactic doesn't prove
goal	1	overflow_add-result	(args.x + args.y) < (2 ^ 8)
fact	args : { x : ℕ; y : ℕ; }
fact	ranges : { x : args.x < (2 ^ 8); y : args.y < (2 ^ 8); }
fact	x : current
hint	change the statement, or bring in a hypothesis that rules out the values shown — `grind_qf`: the goal does not follow.
hint	The hypotheses hold, and the goal fails, where it asks for `Prim.Native.Nat.◌<◌ (Prim.Native.Nat.◌+◌ known.args.x known.args.y) (Prim.Native.Nat.◌^◌ 2 8)`, at `known.args.x` = `199`
hint	`known.args.y` = `57`
goal	2	returns	True
fact	args : { x : ℕ; y : ℕ; }
EXPECTED

result=$("$1" <<'INPUT'
error: `scope` has goals that proofs/ doesn't answer
      x : first
      xy : independent
      y : outer
    goal before, line 3 : True
      x : replacement
        continued
    goal updated, line 4 : True
      -- no longer known: y, absent, y, x
    goal withdrawn, line 5 : True
      x : inner
    goal reintroduced, line 6 : True
INPUT
)
diff -u <(printf '%s\n' "$result") - <<'EXPECTED'
owner	error: `scope` has goals that proofs/ doesn't answer
goal	3	before	True
fact	x : first
fact	xy : independent
fact	y : outer
goal	4	updated	True
fact	xy : independent
fact	y : outer
fact	x : replacement continued
goal	5	withdrawn	True
fact	xy : independent
goal	6	reintroduced	True
fact	xy : independent
fact	x : inner
EXPECTED
