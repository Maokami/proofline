# 0006 · Keep proof checks fresh across edits

**Status** Accepted

**Date** 2026-12-24

**Tracking** [Edit latency](https://github.com/Maokami/proofline/issues/37) · [Measurements](../research/incremental-checking.md)

## Context

Moving from one addition to the next in `Node::sum` can reuse the same trial. Editing an answer changes the input to the checker. A hole diagnostic from an earlier buffer can have the same name and a different expected type. A toolchain replacement can also change the meaning of a goal while every editor buffer stays the same.

The pinned CLI accepts incremental executable builds. Its proof step starts a fresh process. AnTT has an IDE session, but it cannot retain the configured Rattle resolver, checked logic and module environment through that interface. The [phase probe](../research/incremental-checking.md#stage-boundaries) places the selected theorem invocation alone above the one-second target. Keeping a Docker container alive would still pay this cost.

## Decision

Keep the [current trial adapter](../../goals.ts). Reuse completed generated goals only when all their inputs match. A remaining-goal request after an answer edit must consult the checker. Reuse a [dependency bundle](../../trialSession.ts) only under the same installation, graph and dependency inputs. Always run explicit verification and candidate checks from fresh snapshots without this bundle.

Use the same installation identity for strict workspace revisions and checker caches. A changed revision expires the previous hole locations, goal links and theorem evidence. The editor can display an older pinned view as stale. Redrawing it cannot invalidate a newer result.

Reconsider a persistent worker when it can retain the actual Rattle environment, release per-request allocations, identify affected modules and acknowledge cancellation. Keep it trial-only until the scope of its results can be established independently.

## Consequences

After editing an answer, users may wait several seconds for the compiler. Cursor navigation, inspection of written references and the trial process can progress independently. The [one-second goal](https://github.com/Maokami/proofline/issues/37) stays open.

The installation identity uses file metadata for the compiler, reader, adapter, manifest, theorem arguments and selected inputs. This assumes an intact, read-only installation. It does not hash every installed file on each cursor move. Use the [installer checks](0003-build-inputs.md) when installing or replacing the toolchain.

## Validation

Compare the full diagnostic, source, range, document version and reader output with a fresh check for the same input. Exercise an earlier declaration, a transitive dependency, a superseded request and a toolchain replacement in a disposable copy. [Revision tests](../../test/revisions.lua) require old verification requests to be rejected before checking. An empty remaining trial cannot authorize a theorem or edit.

For a future worker, publish cold controls and at least 30 warm samples per fixture. Compare median, p95, memory and phase costs. A speedup with a stale diagnostic fails the experiment. Retain the fresh path when the worker lacks a capability or cannot establish input identity.
