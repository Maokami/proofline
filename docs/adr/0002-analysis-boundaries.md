# 0002 · Keep reusable analysis in Rattle and specify its guarantees in AnTT

**Status** Accepted

**Date** 2026-12-24

**Tracking** [Engine and proof coverage](https://github.com/Maokami/proofline/milestone/5)

## Context

Opening an unfamiliar project should allow navigation before installing the Linux compiler. The compiler is also the best source of typed operations and proof obligations. The same user can work in both environments.

## Decision

- Keep deterministic analysis with a small input and a meaningful contract in Rattle. Use the portable [Wasm engine](../../engine/src/main.rt) for editor queries where possible. State the property in [AnTT](../../engine/specs/Lib.antt).
- Use the native [driver](../../driver/src/main.rt) for the pinned compiler session. Keep [goal reconstruction](../../goal-reader/src/main.rt) isolated from display and editor state. Preserve unknown locations and ambiguity.
- Keep LSP, process control, filesystem access and snapshot comparison in the host. Lua owns Neovim windows, mappings and user-approved edits. The standalone AnTT server retains its own project environment.

Running the full compiler for every cursor move would make basic navigation depend on Docker on macOS. Reimplementing compiler semantics in the source index would make the editor responsible for a second language definition. Prefer a versioned compiler adapter for facts that require compiler authority.

## Consequences

The host still performs lexical indexing, candidate discovery and some matching. Move a rule behind the Rattle boundary when it can be tested in both execution paths and its contract states a useful invariant. Keep unsupported cases visible. A model proof, a native contract check and Wasm comparisons provide distinct evidence. The native driver currently uses `--unproved`.

## Validation

Check [the engine](../design.md#what-is-checked) independently, compare native and Wasm fixtures, and exercise [the driver](../../test/steps.ts) on repeated and multiline calls. Run the editor without the driver as well. A missing compiler must leave source navigation usable and avoid claiming a typed result.
