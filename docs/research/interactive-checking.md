# Checking one proof expression while another hole remains

**Experiment on [v0.5.0](https://github.com/Maokami/proofline/tree/ce6b2f9f7c603ff1de9a8ef172e7e19ec99289d2) · [Decision](../adr/0004-candidate-evidence.md).** Keep the single full theorem
run on a temporary candidate snapshot. On failure, show what the compiler
reported at the edit and which holes remain. Reserve the existing checked
edit action for a successful theorem on that exact snapshot. An explicit
local fit result needs evidence from the AnTT elaborator.

## Reproduction

Tested with Rattle and AnTT at [3237c1496](https://github.com/anthropics/rattle/tree/3237c1496bb7566637d2bacf51c67d8c984d4e56)
in the Linux amd64 Docker runner. In `vec/app/proofs/Nodes.antt`, keep the
`λ known.` binder and change only the expression following it. Both fields
belong to the same declaration, `impl-Node-sum`. Line 70 must establish
`known.loop-index.total + known.sum.result < 256`. Line 71 concerns the index.

| Line 70 | Line 71 | Observed result |
| --- | --- | --- |
| `?target` | `?other` | Holes at 70:33 and 71:33 |
| Original `omega only (…)` | `?other` | Just the hole at 71:33 |
| `known.requires` | `?other` | Type mismatch at 70:33 and hole at 71:33 |
| `{! known.requires !}` | `?other` | Two holes, explicit rejection of the probe at 70 |
| `{! known.requires !}` | `known.missing` | Missing field at 71:38, hole at 70 **without** a rejection |
| `{! ? !}` | `?other` | Two holes, no rejection of the probe |

All rows returned exit 1 in remaining mode. For the two direct candidates,
full theorem mode returned byte-identical diagnostics to remaining mode.
With the original expressions restored, the full theorem run succeeded.
The following commands reproduce one row from the repository root with
`RATTLE_ROOT` and `PROOFLINE_TOOLCHAIN` set as in the trial benchmark.

```bash
d=$(mktemp -d)
trap 'rm -rf -- "$d"' EXIT
vec="$RATTLE_ROOT/rattle/tests/programs/vec"
mkdir -p "$d"/{deps,graph}
cp -RL "$vec/app" "$d/app"
cp -RL "$vec/vec" "$d/deps/vec"
printf 'vec\n' > "$d/graph/app"
: > "$d/graph/vec"
sed '70s/known\. .*;/known. known.requires;/;71s/known\. .*;/known. ?other;/' \
  "$vec/app/proofs/Nodes.antt" > "$d/app/proofs/Nodes.antt"
bash tools/run-proof-trial.sh "$PROOFLINE_TOOLCHAIN" "$d" app impl-Node-sum remaining vec
# Repeat with verify in place of remaining for the full theorem step.
```

## What the installed CLI can establish

* Bind the request to the source revision, exact named-hole range, candidate,
  dependency inputs and toolchain. Discard stale results. Parse raw stderr
  before the display limits in `goals.ts` and `trialIssues.ts`. Match the file,
  excerpt and scalar marker against the **edited** snapshot.
* On exit 1, require a complete `found N error(s)` trailer and account for
  every diagnostic. The compiler prints at most 100 errors and the wrapper
  copies 256 KiB. Treat missing blocks, unmapped locations, new holes inside
  the edit, resource failures or unrelated type errors as inconclusive.
  If a complete report contains a diagnostic overlapping the candidate, report
  that location. If all reported errors are other named holes outside the
  replacement, show their locations in the temporary snapshot. The diagnostics
  alone cannot establish that every deferred comparison finished or that
  the candidate fits.
* `--only` matches function prefixes. `--no-callees` restricts the callees
  included in the trial. Trials skip proof linking in `rattle/compiler/proving/prover/src/theorem.rt:421–425`.
  See also `rattle/compiler/proving/prover/src/theorem/named.rt:37–75`. A theorem still relies on
  dependency contracts and covers the compiler-selected obligations.

## Where to expose structured evidence

Paths below refer to the pinned upstream tree. AnTT already judges
`{! expression !}` separately. A refused declaration can leave a probe
unjudged. Rattle's
`rattle/compiler/antt-facade/src/explain.rs:20–30` emits negative
and deferred explanations. Its `report.rs:243–268` filters out the
`probe not judged:` note. This explains the fifth row above. A declaration
with holes stays outside kernel admission as described in
`antt/crates/antt-elab/src/session/reports.rs:9–24`. Standalone AnTT also lacks the generated Rattle modules
assembled in `rattle/compiler/proving/prover/src/theorem.rt:401–419`.

1. In `rattle/compiler/antt-facade/src/check.rs:261–285`, capture the final
   module reports before diagnostic filtering. Reuse
   `antt_elab::report::goal_json` (`antt/crates/antt-elab/src/report.rs:7266`).
   Map every span with `ModuleReport::placed` and the location handles as in
   `antt-facade/src/report.rs:178–199`. Keep declaration status, notes,
   omitted data and unplaced spans. Carry this through the Rattle bindings in
   `rattle/compiler/antt/src/facade.rt:630–669`, `project.rt:728–739` and
   `send.rt:479`.
2. Return a versioned report with request identity, source-relative UTF-8
   byte ranges, declaration and branch-specific goal IDs, context, expected
   type, probe and completion status. A missing probe, stopped run or
   ambiguous span means unknown. Surface `refusal`, `unchecked` and `owed`
   separately. Only an explicitly judged `fits` with no deferred obligations
   or nested holes supports a local fit message. Other holes can still prevent
   admission. Keep theorem status independent.
3. For Rattle operations, collect the owner, statement span, record entries,
   claim and advice from
   `rattle/compiler/proving/proof-terms/src/certificate/known.rt:314–327`
   and `terms/text.rt:132–174` before facts
   become text deltas. Keep generated obligations separate from authored
   AnTT holes. Preserve absent sites and branch-specific records. Correlate
   refusals by the actual answer key in `prover/src/generated/answers.rt`,
   without inferring a proof from an absent diagnostic.
