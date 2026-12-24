# 0004 · Attribute candidate diagnostics without inferring local acceptance

**Status** Accepted

**Date** 2026-12-24

**Tracking** [Probe the pinned checker](https://github.com/Maokami/proofline/issues/19) · [Preview one candidate](https://github.com/Maokami/proofline/issues/20) · [Structured report](https://github.com/Maokami/proofline/issues/23)

## Context

A developer filling the addition proof in `Nodes.antt:70` still has a hole at line 71. Replacing the first hole with `known.requires` produces a type error. The [probe experiment](../research/interactive-checking.md) shows that an unrelated failure can suppress an explicit rejection from AnTT. Silence at the candidate cannot establish that it was elaborated or accepted.

## Decision

Run a fresh theorem command over one temporary replacement of a reported hole. Preserve the original editor diagnostics and verification signs. On failure, require complete compiler output with a matching diagnostic count, excerpts and Unicode markers before attributing any message to the replacement. Use ranges from the temporary text only.

| Evidence | What the editor may say | Edit allowed |
| --- | --- | --- |
| A non-hole diagnostic intersects the proposed expression | Diagnostic at candidate | No |
| Every reported diagnostic is a named hole outside the replacement | Only other holes reported | No |
| Partial output, another failure, a hole inside the term or uncertain mapping | Candidate inconclusive, or show the execution error | No |
| The theorem command succeeded with its required artifact | The temporary crate passed that check under its stated assumptions | Only on an explicit request with current inputs |

Keep [ADR 0001](0001-evidence.md) in force. A successful overlay never marks the original buffer as verified. An applied edit remains unsaved. The ordinary verification command still runs on the edited crate.

## Consequences

A writer can investigate an error at one hole even with several incomplete answers. Applying a candidate remains conservative and costs a fresh theorem run. Avoid extra probe wrappers or treating a difference in error counts as success. Reconsider local fit only if a versioned checker report supplies explicit, complete elaboration evidence for that term.

## Validation

Restore the original expression on line 70 while line 71 has a hole. Verify that the second hole is reported and no edit is offered. Try `known.requires` and expect a diagnostic at the candidate. A missing trailer or changed source invalidates attribution. Restore both original answers to test explicit application and the independent crate check.
