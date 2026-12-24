# Which facts survived elaboration?

At [Rattle `3237c1496`](https://github.com/anthropics/rattle/tree/3237c1496bb7566637d2bacf51c67d8c984d4e56), a successful filtered theorem trial can leave a checked AnTT module in its private output cache. [Issue 27](https://github.com/Maokami/sidefang/issues/27) asks what that module can tell the editor about the two additions in [`Node::sum`](https://github.com/anthropics/rattle/blob/3237c1496bb7566637d2bacf51c67d8c984d4e56/rattle/tests/programs/vec/app/src/main.rt#L46-L48).

**A written tactic input can disappear from the printed field term.** In a temporary copy of [`Nodes.antt`](https://github.com/anthropics/rattle/blob/3237c1496bb7566637d2bacf51c67d8c984d4e56/rattle/tests/programs/vec/app/proofs/Nodes.antt#L44-L87), add `with_this_child known.at-sum-requires` as the first argument of `omega only` on line 71. This supplies another fact to the index addition, one line below the addition to `total`.

The trial succeeds. Compared with the original, the module's `source` digest changes, its `items_sha256` stays the same and the printed `impl-Node-sum.@unfolding` is byte-identical. The helper is absent from the checked index field in both versions. Replacing just the added name with `missing_child` fails at 71:45. This control establishes that checking reached the extra input. The artifacts do not say how the tactic processed it.

## Reproduce

Use a Git checkout at the pin, a [matching installed toolchain](../guide.md#compiler-goals) with the v2 goal reader, Python 3.10+, Node, a local Linux amd64 `debian:bookworm-slim` image and [AnTT from the same checkout](https://github.com/anthropics/rattle/blob/3237c1496bb7566637d2bacf51c67d8c984d4e56/antt/README.md#getting-started). Run from the Sidefang root.

```sh
export RATTLE_ROOT=/absolute/path/to/rattle
export PROOFLINE_TOOLCHAIN=/absolute/path/to/toolchains/3237c1496
export ANTT_BIN=/absolute/path/to/antt
python3 research/fields/probe.py
```

The [harness](../../research/fields/probe.py) archives the upstream fixtures at the pin and runs the [trial variants](../../research/fields/trial.sh) in temporary storage. It uses the real `app` crate, compiled `vec` dependency, generated contracts, selected `impl-Node-sum` and normal remaining-goals arguments with contract records. It never edits a checkout or loads the module into an editor. `--skip-print` exercises the trial controls, artifact collection and synthetic reader tests without the AnTT CLI. Its report has `field_uses: null`. The full run lists every field by name, including observed zero counts. The engine workflow runs the full probe on field or trial adapter changes, on a manual run, when the printer is already available or when the comparison base is unavailable.

| Trial | Change | Observed result |
| --- | --- | --- |
| Original and repeat | No edit, same output directory | Both succeed |
| Declaration | Rename the signature and definition to `with_test_child` | One scope error at 65:39 even though three old uses remain |
| Isolated and fresh | Repair all old uses except line 70 | Same diagnostic at 70:45 with reused and fresh output paths |
| Repaired | Rename all occurrences consistently | Succeeds with the new name in the projected fields |
| Restored | Restore the original source | Succeeds with the original projections |
| Surplus and missing | Extra input on line 71 in independent outputs | Valid input leaves identical printed terms, unknown name fails at 71:45 |

Only selected successful steps export artifacts. A failed run may leave earlier records on disk. One error location does not identify every affected field.

## What the reader sees

The adapter copies `Rattle-app-crate-proofs.Nodes.oantt` before the sandbox exits. This preserves the [checked module](https://github.com/anthropics/rattle/blob/3237c1496bb7566637d2bacf51c67d8c984d4e56/antt/docs/packaging.md#L448-L456) produced alongside generated definitions. Running a standalone check on the source file would require reconstructing that environment.

- `antt print --json` gives module metadata, including the format (98), item count and digest, reads and holes. In this example `tactic_calls` is null. The harness checks the module identity, format and empty hole, refused and skipped declaration lists. The printer can read artifacts from a different build. Printing does not recheck the module.
- `antt print` exposes the [term listing](https://github.com/anthropics/rattle/blob/3237c1496bb7566637d2bacf51c67d8c984d4e56/antt/docs/listing.md#L174-L190). The [Rattle reader](../../field-reader/src/main.rt) visits the nine outer fields of the selected unfolding and counts explicit `(def "…")` occurrences by fully qualified name. It separately reads the helper body.
- The restored [declaration pack](https://github.com/anthropics/rattle/blob/3237c1496bb7566637d2bacf51c67d8c984d4e56/antt/docs/packaging.md#L819-L829) contains two historical records for `impl-Node-sum`. One mentions the renamed helper, one the original. Each has a scope and an interface read for its helper, with no corresponding field identifier. Combining these records would mix revisions.

| Field | Written occurrences of `with_this_child` | Printed definition occurrences |
| --- | ---: | ---: |
| `sum-requires` (65) | 1 | 1 |
| `overflow_add-total` (70) | 1 | 1 |
| `overflow_add-index` (71) | 0, then 1 in the surplus case | 0 in both |
| `loop-index-preserved` (76) | 1 | 2 |
| Other five fields | 0 | 0 |

The helper body contains one explicit reference each to `Trees.sum_from-next` and `Trees.has_children`. This supports a two-step trace from `overflow_add-total` through `with_this_child` to `sum_from-next`. An occurrence count measures syntax in the printed term. It cannot establish necessity, the source span for a particular copy, tactic selection or runtime order.

## Limits

The [specification](../../field-reader/specs/Lib.antt) covers the byte transition and the origins of structural parentheses. The probe builds with `rattle-run --proved`. It tests the complete reader with quotation, escape, Unicode, duplicate field and malformed input cases. There is no proof of parser correctness, elaboration or semantic dependency. The projection assumes the printer's single-line `lam this_target` shape, at most 256 fields and 256 KiB per input term, simple labels and unescaped definition names. The editor checks the pinned format and kernel. It does not validate arbitrary listings.

## In the editor

The [trace on E](../guide.md#trace-one-answer) follows [ADR 0007](../adr/0007-field-evidence.md) and reads a fresh filtered trial for one attached record answer. The trial discards its private output after use. It never imports historical declaration reads. The server checks the snapshot and selection again on return. No trace creates a theorem verdict or green gutter mark.

Aliases of one resolved declaration share a row so its term count appears once per parent. The source tree stops at six edges, 160 nodes and 2,048 occurrences per parent. The printer adapter limits the module to 4 MiB and the selected terms to 2 MiB across at most 128 unfoldings. Unsupported helper bodies, ambiguous names, projections, missing modules and failed checks have no printed count. Follow source locations even when counts are absent. The [Neovim test](../../test/trace.lua) exercises both additions with unsaved edits.
