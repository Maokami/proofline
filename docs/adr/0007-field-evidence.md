# 0007 · Attribute proof dependencies to the evidence that names them

**Status** Accepted

**Date** 2026-12-24

**Tracking** [AnTT field experiment](https://github.com/Maokami/sidefang/issues/27) · [Proof trace](https://github.com/Maokami/sidefang/issues/28)

## Context

In [the two additions](../research/field-dependencies.md), an extra written input to `omega only` changes the module source digest while the printed term stays identical. In another field a helper appears twice after elaboration despite being written once. The declaration cache also retains reads from an older spelling of the helper.

## Decision

Keep each observation with the smallest scope its producer actually identifies. A displayed edge must answer both “where did this come from?” and “for which inputs?”

| Producer | Permitted claim |
| --- | --- |
| Source index | An occurrence was written at this range. Resolution may give a declaration or several candidates. |
| Module or declaration group | The checker recorded a read at this scope. Historical reads remain separate. |
| Matching field unfolding | This fully qualified definition occurs in the printed term for this field. Retain multiplicity independently of source counts. |
| Tactic events | Show a tactic's choices only when a producer reports them for this invocation. |

Join a field to an operation only after establishing the toolchain, crate, inputs and revision, check mode and selection, owner, current module artifact and unique field. Require the completed run that produced or validated that artifact. A filename or the presence of a declaration in a cache cannot establish that relation. Preserve the difference between unsupported evidence and an observed zero count.

If any of these checks fail, keep the supported source or group information and omit the finer attribution. Never copy a group read onto all fields or pair repetitions by order. Keep [the theorem verdict](0001-evidence.md) independent of every dependency display.

## Consequences

A reader can follow a source link immediately, then inspect separately what survived elaboration when matching data is available. Additional checks cost time and some links stay unresolved. Avoid inferring logical necessity, tactic order or executable behavior from term structure. The editor may run the [Rattle reader](../../field-reader/src/main.rt) only on an explicit request for a current observation. Run a fresh filtered trial with private output, require the exact source and artifact digests, and compare both printer views at the pinned format and kernel. Accept a unique record field with its own owner and module. Project only bounded single-line unfoldings, with separate counts for same-module helpers. A stale response, unsupported shape or missing tool leaves only source navigation available.

## Validation

Run the [field probe](../../research/fields/probe.py) with the pinned AnTT printer. Require the restored history to keep both spellings separate, the extra written input to leave the checked items unchanged and an invalid spelling to fail at the edited location. The [live editor test](../../test/trace.lua) and [reader tests](../../test/fieldTrace.test.ts) complement that experiment. Test an edited buffer, ambiguous owners, two copies of a helper in one field, a failed check with an old cache and a missing artifact. None may establish a new per-field verdict.
