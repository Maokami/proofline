# 0008 · Inspect a generator observation in a separate trial

**Status** Accepted

**Date** 2026-12-24

**Tracking** [Compiler origins](https://github.com/Maokami/sidefang/issues/42) · [Earlier evidence rules](0005-structured-report.md)

## Context

Two callers can produce identical diagnostics for a shared obligation. A function can have several operations on one line and several goals for one call. The released reader preserves displayed terms. The generator still knows the owning item, statement point, original expression and answer route before printing. Recovering those requires an instrumented compiler and a matching checker environment.

## Decision

Offer an explicitly configured inspection with `O`. Keep the normal workbench, typed driver, proof edits, checks and release binaries independent of it. Run the private control and instrumented trial on an isolated copy of the same current inputs. Require the same exit code and identical diagnostics. Admit only a complete [versioned report](../../research/report/README.md) with the intended selection, target and toolchain. Recheck the input digests and editor revision before displaying it.

The public UI describes the result of **this additional trial**. Retain the observed item and point, ordered binders and claim root. Use the statement's projected byte range only inside the selected body, file and diagnostic line range. Label expansion sites and multiline spans. Never change the normal cursor ranking, replace a driver's operation span or infer a new link from a diagnostic line. If the compiler gives no usable site, omit the jump. Keep manual entries, inferred contracts and shared requests distinct. The editor exposes only an unambiguous ordinary goal.

The producer reports a route chosen by the generator. An observed tactic can fail. A written proof may contain a hole. Only the independent [verification path](0001-evidence.md) can issue a theorem result.

## Consequences

The private build changes unproved compiler code. Its artifacts are local to a pinned source tree, checker image and regenerated standard contracts. The user must explicitly configure both scratch directories. Running two independent trials costs time. A missing producer, stale snapshot, failed comparison or unsupported shape keeps ordinary source navigation available. Do not auto-install or ship this build.

Revisit default enablement only with a maintained distribution, compatible upstream interface, bounded cost, cancellation tests and new evidence for all supported origin classes. Until then companion records can be inspected offline and cannot supply an ordinary term graph, binder context or jump.

## Validation

[Replay the controls](../research/compiler-origins.md) including both borrowers, the manual entry, an inferred contract and the 19 labeled source sites. Reject duplicate, partial, cyclic or mismatched records. Check UTF-8 offsets, UTF-16 editor ranges and stale requests. Follow a statement from the AnTT answer in [a real Neovim session](../../test/origin.lua). Check the default installation without the experiment as well.
