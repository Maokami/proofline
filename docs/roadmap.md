# Sidefang roadmap

Start at a Rattle operation. Read its contract and the obligation the compiler generated. Inspect the AnTT answer or begin a missing one, then check the result without losing the implementation.

[Live roadmap and progress](https://github.com/Maokami/sidefang/issues/13) · [Milestones](https://github.com/Maokami/sidefang/milestones) · [Decisions](adr/README.md) · [Releases](https://github.com/Maokami/sidefang/releases)

Versions below are targets. Each linked issue owns its acceptance criteria, dependencies and current state. The [v0.5.0 walkthrough](https://github.com/Maokami/sidefang/blob/v0.5.0/docs/neovim.ko.md) is the starting point.

## P0 · [v0.6.0 · Proof Workbench](https://github.com/Maokami/sidefang/milestone/1)

At `vec/app/src/main.rt:47`, select the addition and find its answer without reading a long list of facts. Remove that answer in an unsaved buffer and begin another one.

- [Identify the selected goal and its written evidence](https://github.com/Maokami/sidefang/issues/14) even when several goals share one line.
- [Open an absent answer](https://github.com/Maokami/sidefang/issues/15) and preview an unsaved draft where the destination is unique.
- [Expand a dependency branch](https://github.com/Maokami/sidefang/issues/16) from the addition through a helper to the invariant.
- [Distinguish compiler, trial and theorem results](https://github.com/Maokami/sidefang/issues/17) as the source changes.
- [Restore compiler downloads and reproducible builds](https://github.com/Maokami/sidefang/issues/35) after the original distribution became unavailable.

## P1 · [v0.7.0 · Interactive proof editing](https://github.com/Maokami/sidefang/milestone/2)

Work on one unfinished field while another is still open. An unrelated failure must not be attributed to the selected term.

- [Navigate holes](https://github.com/Maokami/sidefang/issues/18) and read their expected types.
- [Measure what the pinned checker exposes](https://github.com/Maokami/sidefang/issues/19) before [adding candidate feedback](https://github.com/Maokami/sidefang/issues/20).
- [Suggest declarations in the current scope](https://github.com/Maokami/sidefang/issues/21) and preview applications.
- [Measure edit latency and reuse safe inputs](https://github.com/Maokami/sidefang/issues/22). Compare complete diagnostics under cold, warm and changed inputs.

## P2 · [v0.8.0 · Structured compiler integration](https://github.com/Maokami/sidefang/milestone/3)

Carry a goal from the compiler to the editor with its origin, context and scope intact.

- [Prototype a versioned report](https://github.com/Maokami/sidefang/issues/23) and [measure exact operation links](https://github.com/Maokami/sidefang/issues/24) on a pinned corpus. The [compiler experiment](research/structured-report.md) and [ADR 0005](adr/0005-structured-report.md) describe which origins can be recovered.
- [Check freshness and scope transitions in Rattle and AnTT](https://github.com/Maokami/sidefang/issues/25).
- [Preserve full contexts through replay and comparison](https://github.com/Maokami/sidefang/issues/26), including duplicate and withdrawn facts.
- [Investigate sub-second feedback after editing an answer](https://github.com/Maokami/sidefang/issues/37). The [navigation measurements](research/check-latency.md) and [edit probes](research/incremental-checking.md) cover different requests. The [phase measurements](research/worker-phases.md) and [immutable input experiment](research/retained-worker.md) guide the next worker design. [ADR 0006](adr/0006-checker-lifetime.md) explains why the one-second target remains open.

## P3 · [v0.9.0 · Semantic proof explorer](https://github.com/Maokami/sidefang/milestone/4)

Trace a change to a contract through the proofs that may depend on it.

- [Investigate what the AnTT environment can export](https://github.com/Maokami/sidefang/issues/27). The [field experiment](research/field-dependencies.md) and [ADR 0007](adr/0007-field-evidence.md) distinguish written inputs, declaration reads and printed terms.
- [Inspect a compiler origin](https://github.com/Maokami/sidefang/issues/42) with the [opt-in producer](research/compiler-origins.md). [ADR 0008](adr/0008-origin-producer.md) keeps its statement ranges separate from the [editor's operation links](research/operation-links.md).
- [Trace an answer](https://github.com/Maokami/sidefang/issues/28) with [`E` in the workbench](guide.md#trace-one-answer). Compare the same helper in two fields and keep unavailable counts distinct from observed zeros.
- [Show why a proof needs another look](https://github.com/Maokami/sidefang/issues/29). [Start from a precondition or invariant](guide.md#revisit-proofs-after-an-edit), inspect the shortest local path and check the crate again.

## P4 · [Compiler coverage and self-verification](https://github.com/Maokami/sidefang/milestone/5)

Extend coverage as upstream interfaces mature. No release date is assigned.

- [Resolve traits, macro expansions and external crates](https://github.com/Maokami/sidefang/issues/30) with matching build inputs.
- [Search elaborated types and inspect tactic effects](https://github.com/Maokami/sidefang/issues/31) where checker evidence is available.
- [Develop Sidefang with its own workbench](https://github.com/Maokami/sidefang/issues/32). [Edit a loop invariant in the resolver](self-hosting.md) and review the boundary between the checked Rattle core and its adapters.

## Making changes to the plan

Use the pinned issue to find work and the milestone to see what is left. Link a PR to the smallest issue it completes, record the example and checks at the reviewed commit, and close it on merge. Link partial work with `Refs`. If a constraint changes, record the evidence on the issue, adjust its milestone and prerequisites, and update this page when the intended workflow changes. Use an [ADR](adr/README.md) for durable architecture decisions.

For a preview, verify the merged revision and its artifacts, publish the release and close the milestone after accounting for outstanding work. Keep the roadmap index open.
