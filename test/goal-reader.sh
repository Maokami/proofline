#!/usr/bin/env bash
set -euo pipefail
[[ $("$1" --protocol </dev/null) == proofline-goals-v2 ]]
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
diff -u <(tail -n 4 <<<"$result") - <<'EXPECTED'
scope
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

# A derived goal can have no line even when its owner has an excerpt.
# The CLI omits the excerpt and indentation entirely for a missing source.
result=$("$1" <<'INPUT'
error: `parent` has goals that proofs/ doesn't answer
    --> /input/app/src/lib.rt:1024:1
     |
1024 | fn parent()
     | ^
    given invariant : Type
      -- invariant is { inner : ℕ; }
      outer : ℕ
    goal derived : (x : ℕ) → x ≡ x
      -- a `usize` may have 32 bits here, unless the crate has #![targets("x86_64-linux")]
      -- check the guard
    goal actual, line 1040 : True
      -- possible counterexample: first
      -- `outer` = `17`
error: `inner` has goals that its tactic doesn't prove
given other : Type
  -- possible counterexample: outside a goal
  arg : ℕ
goal unlocated : True
  -- possible counterexample: second
  -- `arg` = `42`
  -- no longer known: arg
  -- orphaned comment
goal empty, line 7 : True

      -- ignored
error: other error
    goal stray, line 17 : False
error: `third` has goals that proofs/ doesn't answer
goal standalone : True
INPUT
)
diff -u <(printf '%s\n' "$result") - <<'EXPECTED'
owner	error: `parent` has goals that proofs/ doesn't answer
source	/input/app/src/lib.rt:1024:1
given	given invariant : Type
goal	0	derived	(x : ℕ) → x ≡ x
fact	outer : ℕ
hint	a `usize` may have 32 bits here, unless the crate has #![targets("x86_64-linux")]
hint	check the guard
goal	1040	actual	True
fact	outer : ℕ
hint	possible counterexample: first
hint	`outer` = `17`
owner	error: `inner` has goals that its tactic doesn't prove
given	given other : Type
goal	0	unlocated	True
fact	arg : ℕ
hint	possible counterexample: second
hint	`arg` = `42`
goal	7	empty	True
owner	error: `third` has goals that proofs/ doesn't answer
goal	0	standalone	True
EXPECTED

# The compiler appends manual obligations after the normal goal list.
# They take an Entry and have no source line or preceding known record.
result=$("$1" <<'INPUT'
error: `f` has goals that proofs/ doesn't answer
 --> /input/app/src/lib.rt:1:1
  |
1 | fn f(n: u8) -> u8 { let mut m = 0; 'step: { m = n; } m }
  | ^
    given loop : Type
      args : { n : ℕ; }
    goal step-requires, line 1 : f-step.requires { args = { n = args.n; }; n = args.n; m = 0; }
    by hand f-step : (e : Entry f-subject) → f-step-goal e
    by hand f-another : (e : Entry f-subject) → f-another-goal e
    to have the default tactic try every goal, put this line in proofs/Lib.antt:
      pub from Rattle.core.specs.Lemmas.Auto use auto as default_tactic
    or answer each goal in proofs/, like this:
      -- A tactic sees inside an `unfoldable` spec only with the line `unfolding NAME` here.
INPUT
)
diff -u <(printf '%s\n' "$result") - <<'EXPECTED'
owner	error: `f` has goals that proofs/ doesn't answer
source	/input/app/src/lib.rt:1:1
given	given loop : Type
goal	1	step-requires	f-step.requires { args = { n = args.n; }; n = args.n; m = 0; }
fact	args : { n : ℕ; }
hand	0	f-step	(e : Entry f-subject) → f-step-goal e
hand	0	f-another	(e : Entry f-subject) → f-another-goal e
EXPECTED
