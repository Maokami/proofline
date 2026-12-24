# 0001 · Keep source, trial and theorem evidence separate

**Status** Accepted

**Date** 2026-12-24

**Tracking** [Scope and freshness](https://github.com/Maokami/proofline/issues/17) · [Individual candidates](https://github.com/Maokami/proofline/issues/19)

## Context

The addition in [Node::sum](https://github.com/anthropics/rattle/blob/3237c1496bb7566637d2bacf51c67d8c984d4e56/rattle/tests/programs/vec/app/src/main.rt#L47) shares a line with two calls. The line can have four goals, the selected addition one, and a trial with answers zero. A filtered trial can skip callees. A proof expression in a temporary buffer can differ from the text being displayed.

## Decision

Keep the producer, the inputs and the scope with each result. Expose only the conclusions supported by that producer.

| Evidence | What a reader can conclude |
| --- | --- |
| Written occurrence or inferred link | A name appears in the source or a declaration may match it. |
| Typed compiler step | The compiler identified an operation in this range. |
| Generated or remaining trial | This run reported these goals or diagnostics using these inputs. |
| Candidate check | The result applies to the temporary replacement and its check scope. |
| Attached crate theorem | A fresh theorem was produced for the selected crate under its supplied contracts. |

A green crate indicator requires a successful, fresh, attached theorem. Empty trials, detached snapshots, source matches and temporary candidates cannot grant it. Invalidate evidence on input changes. A pinned view may preserve a historical display, with actions that could act on stale data disabled or revalidated.

We considered marking a line complete when it disappears from a trial. The selection filters and missing source positions make that unsound. A future per-obligation indicator requires a unique checker result for that obligation and input revision.

## Consequences

Several states can coexist. A verified crate can still have generated obligations worth reading. File-wide gutter marks describe the crate result, with no per-operation verdict implied. Dependencies, excluded functions and executable verification remain separate concerns. See [the exact boundaries](../design.md#compiler-evidence).

## Validation

Use [the paired example](../neovim.ko.md) and [the gutter regression](../../test/feedback.lua). Compare generated and remaining goals, check the crate, then edit the source. Only the explicit crate check should produce a green indicator and the edit should clear it. Also test a detached workspace and an unrelated hole.
