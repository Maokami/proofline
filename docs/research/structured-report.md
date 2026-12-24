# Where a Rattle goal loses its origin

This page records the first experiment with the released compiler. The [instrumented follow-up](compiler-origins.md) runs a separate development build and preserves the original statement point.

[Issue 23](https://github.com/Maokami/sidefang/issues/23) asks whether an editor can inspect a claim, context, source and answer before formatting. At [Rattle `3237c1496`](https://github.com/anthropics/rattle/tree/3237c1496bb7566637d2bacf51c67d8c984d4e56), the released CLI exposes the formatted trial. The generator has richer data internally. The runnable experiment below measures the gap. The [experimental patch](../../research/report/early-hook.patch) exercises a collection point in the compiler front end.

## Reproduce

Use Sidefang with its npm dependencies, the pinned upstream Git checkout, the matching goal toolchain, and a local amd64 Debian bookworm-slim image. No compiler rebuild is required.

```sh
export RATTLE_ROOT=/absolute/path/to/rattle
export PROOFLINE_TOOLCHAIN=/absolute/path/to/toolchains/3237c1496
npm run build
node --test dist/test/reportProbe.test.js
bash research/report/probe.sh > /tmp/proofline-observations.jsonl
git -C "$RATTLE_ROOT" apply --check "$PWD/research/report/early-hook.patch"
```

The [harness](../../research/report/probe.sh) checks the toolchain pin, exports two upstream examples into temporary storage and runs one isolated job at a time. A small [import probe](../../research/report/link.rt) is **expected to fail** with “nothing named `proof_terms` is in scope”. It uses the release's `rattle-run --unproved --build-only` environment. This establishes that the compiler crate is absent from the default search scope. The release's `lib` and standard library directory also lack a `proof_terms.rti`. The probe did not try to rebuild the dependency graph.

The next four invocations use the ordinary generated trial adapter and the installed Rattle v2 reader. Each returned exit 1 and one complete compiler diagnostic. A fifth case replays a synthetic diagnostic through that reader. Output is one JSON object per line. The offline [report tool](../../tools/report-probe.ts) asserts the expected differences. It has no server entry point.

## What survived

| Request | Raw trial evidence | Existing v2 reader | Additional observation |
| --- | --- | --- | --- |
| [block](https://github.com/anthropics/rattle/tree/3237c1496bb7566637d2bacf51c67d8c984d4e56/rattle/tests/programs/by_hand/block) · `first_zero` | Function header at 8, ordinary goals at 12, 14, 20, 12, 12, 22, followed by `by hand first_zero-read` | Six goal rows and one hand row at sentinel line 0 | The manual claim takes its own `Entry`. Both its operation line and record are unknown. It must not inherit the preceding nine displayed facts. |
| [inferred](https://github.com/anthropics/rattle/tree/3237c1496bb7566637d2bacf51c67d8c984d4e56/rattle/compiler/proving/proof-terms/tests/examples/closures/inferred) · `successor` | A closure's inferred requirement and return, followed by the caller's `map-requires-overflow_add-result` and `returns`. All four cite line 16. | Scope reset and two caller goals with four and six facts | Retain the separately named inferred contract and its exact body lines. Its `parameter-1` is outside the caller's displayed context. |
| [shared](../../research/report/shared.rt) · `first` and `second` separately | Byte-identical diagnostics at the static on line 7 with two invariant expressions and one suggestion for `EVENS-invariants` | Zero rows for either request | Preserve the two printed lines in order. The diagnostic names neither borrower. The suggestion does not establish a written answer or the original product grouping. |
| Synthetic `derived` with no excerpt | Unlocated `goal without_source : True` | One goal, line 0 | File, diagnostic site and goal line remain null. This is parser coverage only. |

The shared fixture is a standalone reduction. The full upstream `constants/shared` example depends on `tables` and needs codegen inputs for constant evaluation. The standard trial adapter rejected that dependency before reaching its goals. The reduction uses direct literals and two independent borrowers. It does not establish support for the upstream BUILD settings.

## Observation format

`proofline.trial-observation.v1` records the requested crate and prefix separately from `reportedOwner`. `diagnosticSite` is the CLI's one-based line and scalar column. `reportedLine` is an optional one-based goal line. Neither is an operation range. `claimText` is display text. `context.basis = reader-v2` means the existing Rattle reader replayed printed changes. An empty list means no facts reported. A null context means that the report carries no such record. `inferredContracts` preserves displayed lines, including their indentation. `sharedAnswerSuggestion` is advice. The fields `semanticClaim`, `operationSpan`, `point` and `answer` stay null in every observation.

The harness pairs stdout and stderr from one process. The tool retains the original diagnostic and checks the owner, site, scope count and ordered goal headers against the reader. It requires one diagnostic, the expected footer, a log below 256 KiB and a stream below 8 MiB. Tests cover malformed pairs and omitted locations. This small corpus assumes one `src/lib.rt` and the observed one-line shared expressions. It cannot authenticate arbitrary captures, reconstruct hidden facts, or decode other diagnostic families. The data is for comparison only. No theorem or executable verdict is requested.

## Before formatting

All paths below refer to the pinned source tree under `rattle/compiler/`.

1. [`AskedGoal`](https://github.com/anthropics/rattle/blob/3237c1496bb7566637d2bacf51c67d8c984d4e56/rattle/compiler/proving/proof-terms/src/certificate/known.rt#L314-L327) keeps a private expression, optional record and statement point. `Record.entries_after(None)` returns entries oldest first. The entry number and binder are distinct. [`Builder.each_goal`](https://github.com/anthropics/rattle/blob/3237c1496bb7566637d2bacf51c67d8c984d4e56/rattle/compiler/proving/proof-terms/src/terms/text.rt#L132-L176) can observe them before the context becomes a printed delta. The exported term quantifies over its inputs. The displayed claim can be the inside of a binder.
2. [`Goal` and `Proof`](https://github.com/anthropics/rattle/blob/3237c1496bb7566637d2bacf51c67d8c984d4e56/rattle/compiler/proving/proof-terms/src/lib.rt#L162-L218) expose a claim term and display strings. The point and record entries are already lost at this boundary. `proof_terms::prove` additionally needs a plan, planned item, source, derivation, admitted body and level solution. The existing typed driver alone cannot supply this result.
3. [`Answers.fill`](https://github.com/anthropics/rattle/blob/3237c1496bb7566637d2bacf51c67d8c984d4e56/rattle/compiler/proving/prover/src/generated/answers.rt#L110-L190) chooses between whole answers, named answers, generator defaults, shared obligations and tactics. This is a routing decision. A later refusal can still occur. Its `next_key` creates a deliberately oversized synthetic span for correlation. Never present it as a source range.
4. Manual entries come from `proving/proof-terms/src/resources/hands/declarations.rt`. Closure summaries come from `inferred/reading.rt` and `inferred/callers.rt` under the same crate. [Shared refusals](https://github.com/anthropics/rattle/blob/3237c1496bb7566637d2bacf51c67d8c984d4e56/rattle/compiler/proving/prover/src/generated/answers.rt#L282-L292) become `Error::NoRule`. Regular `Unanswered` and `TacticFailed` already contain strings at `proving/prover/src/error.rt`. Adding JSON only at `cli/rattle/src/sources.rt` would preserve too little.

## What an upstream experiment would need

The [front-end check](../../research/report/check-hook.py) applies the patch to a temporary export of the pin and builds 68 interfaces. It generates MIR for `proof_terms` and `prover`, which checks the patched function bodies via [the CLI's check step](https://github.com/anthropics/rattle/blob/3237c1496bb7566637d2bacf51c67d8c984d4e56/rattle/compiler/cli/src/steps.rt#L121). The check looks for the new observation type and answer branch in the outputs. It neither links nor runs the modified compiler, and does not prove the patch.

Use the generated `listing.rt` from [the driver build](../../tools/build-driver.sh) with the same checkout and toolchain. The check verifies both the listing and compiler digests and leaves the upstream checkout unchanged.

```sh
export PROOFLINE_LISTING=/absolute/path/to/build/listing.rt
python3 research/report/check-hook.py
```

The patch illustrates collecting the statement point, file number and span, a display claim and ordered entry numbers with rendered types while expressions are alive, then recording the branch taken during answer selection. It collects ordinary goals unconditionally and has no wire sink. It omits the semantic term encoding, the outcomes of tactic calls, manual entries, inferred contracts and shared subclaims. It cannot power a client.

A supported implementation would need a bounded, opt-in observer inside the matching compiler build, an owned term representation and explicit events for those omitted cases. Keep output separate from stderr. Carry the containing body and any macro expansion mapping. [`base::Span`](https://github.com/anthropics/rattle/blob/3237c1496bb7566637d2bacf51c67d8c984d4e56/rattle/compiler/base/src/span.rt#L10-L17) uses a relative byte origin, and `line_text` can move a return's displayed line to the tail. A point is local to a body. Neither a line nor a diagnostic hash identifies one operation.

The [proof-terms rule](https://github.com/anthropics/rattle/blob/3237c1496bb7566637d2bacf51c67d8c984d4e56/rattle/compiler/proving/proof-terms/BUILD.bazel) depends on compiler crates including `goals`, `levels` and `antt`. The [AnTT bridge](https://github.com/anthropics/rattle/blob/3237c1496bb7566637d2bacf51c67d8c984d4e56/rattle/compiler/antt/BUILD.bazel) requires the Rust `antt-facade`. A modified producer would need corresponding compiler interfaces and implementations, the facade, matching logic and contract inputs, and a rebuilt compiler or upstream-provided observer binary. Recheck the release pin and schema together. See [ADR 0005](../adr/0005-structured-report.md).
