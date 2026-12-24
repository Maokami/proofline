# Private trial origin producer

This experiment records what the generator knew before printing a trial. It uses the Rattle compiler at `3237c1496bb7566637d2bacf51c67d8c984d4e56`. The [earlier probe](../../docs/research/structured-report.md) describes the released reader and the front-end check. The build applies [early-hook.patch](early-hook.patch), [producer.patch](producer.patch) and [companions.patch](companions.patch) in order. The resulting binary accepts only the v2 opt-in.

## Build and run

Use disposable absolute paths outside the Rattle checkout. The [private checker build](../checker/) must already have completed its 209-object stage, image link, checked logic and standard contracts. Its architecture is Linux x86-64. The pinned release supplies the compiler for the rebuild and the read-only standard inputs. The experiment needs a local `debian:bookworm-slim` amd64 Docker image and Python 3. It does not install or replace an editor toolchain.

```sh
export RATTLE_ROOT=/absolute/path/to/rattle
export PROOFLINE_TOOLCHAIN=/absolute/path/to/toolchains/3237c1496
export CHECKER_BUILD=/absolute/path/to/completed/private-checker-build
export ORIGIN_BUILD="$(mktemp -d)"
bash research/report/relink.sh
python3 -B research/report/test_origins.py
python3 -B research/report/sample.py --case vec
python3 -B research/report/sample.py --case vec --mode remaining
python3 -B research/report/sample.py
python3 -B research/report/replay.py vec-generated vec-remaining
```

`relink.sh` archives the pin, patches that export and clones the stage and compiler metadata into the scratch directory. On macOS the copies use APFS cloning. `recompile.sh` runs a single job at a time with one CPU and 3 GiB. It rebuilds the interfaces, codegen interfaces and objects for `proof_terms`, `prover` and the CLI. The import table from all 209 objects must match the checker's byte for byte before linking its existing AnTT image. This tests compatibility at the import boundary only. No bootstrap, proof of the patch or release build is attempted. Embedded compiler metadata is reused. Identify this binary by its own SHA-256, never by the pin alone.

`sample.py` runs the existing trial adapter on a private copy of each fixture. It switches the target of the profile's compiler symlink with a read-only Docker mount. It runs the private checker, then the rebuilt binary disabled and enabled. Each fresh container has networking disabled, one CPU, a 3 GiB limit and writable temporary storage only. Only the final theorem invocation enables `SIDEFANG_ORIGINS_V2`, with the exact planned owner and a matching single `--trial --only OWNER --no-callees` selection. Generated and remaining refer to the adapter's different proof inputs. Both are trials.

The command compares exit codes and diagnostic bytes across all three runs. The JSON envelope includes the normalized arguments, mode, source and dependency tree digest, compiler, image, profile, adapter, standard input and step digests. The runner checks the fixture before and after each triplet and the shared inputs before and after the batch. These checks detect changes between samples. They do not authenticate external artifacts or detect a transient change that was reverted. Use immutable, trusted inputs. The runner leaves TSV and JSON in `$ORIGIN_BUILD/samples` only after the batch passes. A failed retry does not refresh earlier files. Do not reuse them as live editor results.

`replay.py` takes one or more case-mode names and optionally `--samples DIR`. It recreates the fixture from the current scratch export, recalculates the profile and snapshot digests, decodes the entire TSV again, and checks all decoded fields and hashes against the JSON. It runs no compiler. Only the shape of timing metadata, exit code and diagnostic digest is checked because those original outputs are unavailable. A matching replay is a consistency check on local data. It provides no evidence about who produced the files.

## Reading the stream

The wire is UTF-8 TSV on stdout. Diagnostics stay on stderr. Text atoms escape percent, tab, carriage return and newline as `%25`, `%09`, `%0D`, `%0A`. The harness uses fixed identifiers and safe file names. The decoder rejects incomplete framing, ambiguous owners and names, missing expression references, unexpected rows or a mismatched pin, crate or selection.

| Record | Meaning |
| --- | --- |
| `sidefang.origins.v2` | Pin, crate, exact selection, trial flags and `uses_avx512`. This flag alone cannot describe a compilation target. |
| `file` | Original module number and path. An expansion may have no file entry. |
| `goal` | Decimal item bits, owner, goal field, body-local statement point and route chosen in `Answers.fill`. Keep item bits as a string in JavaScript. |
| Optional `site` | Two triples of file number, start byte and length in bytes. The first comes from `Written` and the point's site. The second uses `Crate.place` to project expansions. A projected site can denote an entire macro invocation. |
| `root` | Original `AskedGoal.claim` expression number, goal binder number and presence of a context record. |
| `bind` | Entry number, binder number, binder name, type expression number and rendered type. `entries_after(None)` visits the entire record oldest first, independently of printed changes. |
| `node` | Goal-local expression number, variant and operands. [The encoder](producer.patch) and [decoder](origins.py) specify the positional variants. An unfilled hole is explicit. |
| `display`, `close` | Display claim and goal terminator. Display can omit the outer Pi binder that remains in the graph. |
| `manual` | Caller item and owner, full name of a by-hand declaration, and the subject taking its own `Entry`. |
| `inferred` | Caller item and owner, inferred closure method bits, contract display, count and ordered precondition fields. |
| `shared`, `group` | Borrower item and owner, requested goal, static item bits, common answer name and group count. Each following group has a claim count and ordered displays. |
| `end` | Counts of ordinary goals and companion records. Groups are children of shared requests. A failure earlier in the prover can leave an incomplete stream. |

Read the graph from the claim root and every entry's type root. Numbers are local to the producing run. The observed graph follows the generator's expression accessor. It is neither a serialized kernel proof nor a portable term interchange format. `known` entries can refer to context. A missing site or context remains null. Withhold a jump if a file, byte boundary or source match is uncertain. The `returns` diagnostic can name a later line than its statement's start.

The route can be `whole`, `written`, `unselected`, `generator-default`, `tactic` or `shared:<subject bits>:<answer>`. This identifies what was chosen at generation. The tactic can still fail, a written answer can contain holes, and a trial can fail after generation. No row establishes theorem success. A shared **request** is collected before routing consumes the list, so its presence alone does not imply that the generator used that answer. The decoder requires a matching request for every selected shared route.

`Builder.finish` gathers a separate `companions` array from `hand_names`, the closure contracts available to the selected caller and `asked.shared`. Inferred entries preserve the fields and contract display available there. Shared claims preserve the original grouping and displays. These events have no captured expression graph, binder context or operation position. Their `root`, `context`, `point` and `site` are null, even alongside an ordinary goal. A manual entry takes a distinct hypothesis. An inferred display describes a closure, and a shared expression concerns the static. None inherits a neighboring goal's facts or location. Two zero counts with a valid header and terminator mean **no observations**, with coverage unknown. No entry is reconstructed from a diagnostic.

Capture limits are 1,024 entries and 16,384 graph nodes per goal, 1 MiB of graph rows per goal and 8 MiB for the decoded stream. A `limit` row invalidates the entire observation. Producer checks occur after building individual strings and collecting goals, so the limits do not bound peak memory. This research harness uses a private container, fixed fixtures and a 300-second timeout. Never enable this patch implicitly on a workspace.
