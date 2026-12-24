# Check Sidefang while editing Sidefang

Use the workbench to inspect a contract in the resolver you are running. The engine's Bazel crate is called `proofline` to match the existing AnTT imports. The installed language server uses the compiled Wasm artifact. Editing the source changes the input to the proof checker. Rebuild the artifact to run a new version of the resolver.

## Try the loop invariant

Install the [driver and checker](guide.md#optional-rattle-compiler). Run from the Sidefang checkout. The workspace setting below applies only to this Neovim process. It makes `engine/BUILD.bazel` the entry point for the trial and theorem check.

```bash
npm run build
SIDEFANG_WORKSPACE="$PWD/engine" nvim -u "$PWD/nvim.lua" engine/src/main.rt
```

1. Search for `fn cancel(`. Its postcondition says that removing the first matching term must agree with the AnTT scan. Place the cursor on `ensures` and run `:RattleGoals`. Move down to `for x in base` and find `loop-x-init`. This is the obligation at loop entry.
2. Run `:RattleInvariant` from the Rattle buffer. Choose `loop-x` in [Invariants.antt](../engine/proofs/Invariants.antt). The invariant equates the scan of the remaining input in the current state with the scan of the original input in the initial state.
3. With `:set hidden`, change `now.state` to `now.missing_state` without saving. Return to the source buffer with `:buffer src/main.rt` and run `:RattleVerify`. The reported error should name the missing field. There should be no current theorem marks.
4. Return to the invariant, undo the edit, switch back to `src/main.rt` and run `:RattleVerify` again. The checker should issue a crate theorem under the dependency contracts. A new edit to the proof clears the previous marks.

The [headless regression](../test/selfhost.lua) performs this sequence in memory, including the final invalidation. It leaves the source files untouched. The live check requires Linux x86-64 or the [Docker setup](design.md#mac-with-docker).

## What is covered

The [native build](../tools/build-engine.sh) requests `--proved` for the resolver and both readers. The [Wasm backend](adr/0003-build-inputs.md) is a separate translation step. Byte equality with CI and matching sample outputs are regression checks. They do not prove the backend or the host.

| Component | Rattle contract and AnTT evidence | Execution checks | Remaining assumptions |
| --- | --- | --- | --- |
| Candidate selection | `decide` implements `merge`. Two nonzero candidates collide. Ambiguity persists. `unique` excludes absence and ambiguity. | [Native and Wasm cases](../tools/parity.ts), including repeated candidates | The host enumerates candidates and supplies their names. Source scanning can omit a candidate. |
| Impact and revisit | `root_queue` seeds a reachable queue. `discover` specifies the complete parent and queue update and preserves reachability under the premises below. | All 512 directed graphs on three vertices, each possible root, plus malformed edges and repeated targets | Parsing, the caller's loop, completeness and shortest paths remain outside the proof. |
| Comparison | `scan_one`, `cancel`, `classify`, `compare` and `context` implement the [AnTT replay](../engine/specs/Lib.antt). Two [loop invariants](../engine/proofs/Invariants.antt) and `checked_context` connect the implementation to the contract. | Native and Wasm cases, the self-edit regression and panel comparisons | The host supplies owner and term strings. Text equality does not imply semantic equivalence. |
| Evidence | `evidence` constrains the revision, scope and artifact conditions for a crate verdict. | Native and Wasm transitions, stale-client tests, live checks | Issued revisions, owner identifiers, compiler identity and artifacts originate outside the engine. |
| Dependency reuse | The Rattle decision checks the allowed mode and the three identity tokens for a stored bundle and a requested one. | Native and Wasm cases plus [snapshot tests](../test/trialSession.test.ts) | The [host](../trialSession.ts) computes identity tokens and checks the artifact envelope. An intact installation and complete file graph are required. |
| Goal reader | [Rattle](../goal-reader/src/main.rt) contracts cover withdrawal, update and replay of facts in the reader's scope. | Proved native reader, [shell tests](../test/goal-reader.sh) and live Neovim tests | Parsing diagnostic prose and matching names or locations are separate. This reader does not run in Wasm. |
| Printed field reader | [Rattle](../field-reader/src/main.rt) contracts cover token state including quoted and escaped bytes. | Proved native reader, field probe and [trace regression](../test/trace.lua) | Printer format, full expression parsing and term attribution depend on the pinned tools. This reader does not run in Wasm. |
| Driver, adapters and UI | The proof obligations above apply to the named functions. | Compiler integration, Node tests and headless Neovim | The unproved driver, TypeScript, subprocesses, Lua and operating system remain outside those contracts. |

## A concrete reachability step

Suppose vertex 2 depends on 1, which depends on 0. The reverse graph has rows `[[1], [2], []]`. For three vertices, 3 marks an unvisited parent.

| Action | Parents | Queue |
| --- | --- | --- |
| Start at 0 | `[0, 3, 3]` | `[0]` |
| Discover 1 from 0 | `[0, 0, 3]` | `[0, 1]` |
| Discover 2 from 1 | `[0, 0, 1]` | `[0, 1, 2]` |
| See 2 again | `[0, 0, 1]` | `[0, 1, 2]` |

The new queue is sound if the old queue was sound, the parent belonged to it and the edge really existed. The [AnTT lemmas](../engine/specs/Lib.antt) supply this implication to the [ruleset](../engine/proofs/Lib.antt). As a negative check, changing the parent assignment to store the child in a disposable copy made the proved build refuse `discover-returns-clause-update`.

## Reproduce

```bash
ANTT_ROOT="$RATTLE_ROOT/antt" bash tools/check-spec.sh
npm test
nvim --headless -n -i NONE -u nvim.lua -c 'luafile test/selfhost.lua'
```

The first command needs the matching `ANTT_BIN`. For the full Linux build and native/Wasm comparison, use the [build instructions](design.md#what-is-checked). The [engine workflow](../.github/workflows/engine.yml) additionally compares the checked-in Wasm with a clean rebuild and runs the self-edit regression.
