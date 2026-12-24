# Sidefang design

## Decision

Ship the cross-language resolver as [Rattle source](../engine/src/main.rt) and a matching WebAssembly module. Keep one Node process running the TypeScript host for JSON-RPC, incremental text sync, indexing, UTF-16 source ranges and Neovim requests. This lets Apple Silicon users run the same resolver without installing the Linux compiler. Keep upstream AnTT in charge of standalone project diagnostics.

## A query from end to end

1. The host masks comments and literals, pairs delimiters and collects functions from the crate and unsaved buffers. In vec/app it sends the path `impl Node::sum` to the Rattle program.
2. Rattle normalizes that path to `impl-Node-sum`. The host passes proof signatures and potential owner prefixes, preserving duplicate sites. Rattle matches whole suffixes, including `-needs`, `-given`, helper requirements and named goals. It folds matching candidates with `decide`. Zero means absent, 255 ambiguous. Only a unique result creates an owner edge.
3. Inside that proof, Rattle classifies `overflow_add-total` as an addition to `total`. The host searches the associated function for a single matching compound assignment. Two matching statements give no inferred jump. Invariant lookup similarly scopes fields to the associated given record. The source index recognizes simple answer records and unique named answers. With a matching compiler session, the workbench also distinguishes repeated operations by typed range.
4. Standard definition and hover expose inferred origins. The custom requests `proofline/related` and `proofline/impact` take TextDocumentPositionParams and return Location arrays extended with `kind` and `label`. The latter follows direct references into Rattle contracts and lists the corresponding proof candidates. It does not traverse a call graph.

The [host](../engine/host.ts) exposes byte streams for batches of tab-separated names and a few runtime operations. The guest has no workspace handle. The host invalidates its graph when a scanned document changes. The source index is bounded and lexical. Missing files, different compiler naming rules and shadowing can all affect results.

## What is checked

[AnTT](../engine/specs/Lib.antt) defines merge on natural numbers and proves both identities, collision, absorption and associativity. The Rattle contracts tie the byte decision to merge and specify exactly which states are unique. The native build uses `--proved`. Its [ruleset](../engine/proofs/Lib.antt) includes the default tactic and a proof specializing the context algorithm to exact string equality. The string parser, candidate enumeration, location mapping and compiler backend are outside these specific theorems. An incomplete candidate list can still produce a misleading unique match.

Run the independent spec check from the project root with a matching AnTT checkout and executable.

```sh
ANTT_ROOT=../rattle/antt ANTT_BIN=antt bash tools/check-spec.sh
```

On x86-64 Linux with Node, git, curl, zstd and standard build tools, use an empty directory.

```sh
npm ci --ignore-scripts --include=dev && npm run build
work=$(mktemp -d)
bash tools/build-engine.sh "$work"
cmp "$work/sidefang.wasm" engine/sidefang.wasm
```

The [build script](../tools/build-engine.sh) pins the [Rattle revision](https://github.com/anthropics/rattle/tree/3237c1496bb7566637d2bacf51c67d8c984d4e56), checks hashes of the [preserved rattleup distribution](adr/0003-build-inputs.md), original manifest and compiler, and builds the [rattle-wasm backend](https://github.com/kvnloo/rattle-wasm/tree/eddf482896cb6552ec5566c951a60f856d181f8c). It trusts the supplied toolchain and library artifacts. The WebAssembly path is a separate compilation. CI compares native and Wasm answers with expected results and compares the rebuilt module byte for byte with the shipped file. These checks provide regression evidence only. No end-to-end correctness theorem is claimed.

## Compiler session

Use the driver from the [matching preview](https://github.com/Maokami/sidefang/releases/tag/v0.8.0-beta.2). The following commands use GitHub CLI from the Sidefang checkout. Stop if the checksum fails.

```sh
(
  set -e
  dest="$HOME/.local/share/rattle-lsp/drivers/v0.8.0-beta.2"
  mkdir -p "$dest"
  cd "$dest"
  gh release download v0.8.0-beta.2 --repo Maokami/sidefang \
    --pattern sidefang-driver-v0.8.0-beta.2-linux-amd64.tar.gz --pattern SHA256SUMS
  shasum -a 256 -c SHA256SUMS
  tar -xzf sidefang-driver-v0.8.0-beta.2-linux-amd64.tar.gz
)
```

On Linux x86-64 set these variables before starting Neovim. On macOS follow [the Docker steps](#mac-with-docker) instead. Neither setup installs the separate [goal toolchain](guide.md#compiler-goals).

```sh
export SIDEFANG_DRIVER="$HOME/.local/share/rattle-lsp/drivers/v0.8.0-beta.2/sidefang-driver"
export SIDEFANG_STDLIB="$(dirname "$SIDEFANG_DRIVER")/stdlib"
```

### Build from source

On Linux x86-64, run the engine build above, then run the following with Cargo installed.

```sh
bash tools/build-driver.sh "$work"
export SIDEFANG_STDLIB="$work/stdlib"
export SIDEFANG_DRIVER="$work/sidefang-driver"
nvim -u "$PWD/nvim.lua" engine/src/main.rt
```

The build reads the pinned compiler's Bazel library lists and generates the assembly table with AnTT. The driver uses `--unproved`. It holds an incremental upstream `Session` over a memory filesystem. The host serializes checks, sends changed files and removals under `src/`, normalizes CRLF and rejects stale replies. The source index's size and nesting limits apply. Compiler diagnostics use byte spans, translated to UTF-16 for Neovim. A check does not verify AnTT obligations.

For a small source dependency, use an executable wrapper such as the following. List dependencies first, in build order. Their exported interfaces and layouts are read once at startup. Restart the client after changing them. Use only trusted paths. The adapter never reads driver commands from the workspace.

```sh
#!/bin/sh
exec /absolute/path/sidefang-driver helper=/absolute/path/helper/src/lib.rt
```

In a standalone wrapper the default crate name is `app` and every dependency passed this way is visible. With a configured workspace the host passes the BUILD crate name and a direct dependency list for each target. The Rattle driver selects both interfaces and layouts along those edges. Changing a direct edge invalidates the session even if all source files are byte-identical. Avoid combining wrapper dependencies with a workspace. A concrete implementation witness selects the explicitly implemented method when available. Generic and dynamic calls retain the trait declaration. Indirect calls, full nested expansion mapping, build features and generated sources remain outside this adapter.

Set `SIDEFANG_WORKSPACE` to a trusted absolute Bazel workspace root to load dependencies from disk. For the vec demo use `export SIDEFANG_WORKSPACE="$HOME/projects/rattle/rattle"`. The host recognizes simple literal double-quoted local labels in one active rattle_library, rattle_binary or program_test rule. It never evaluates Starlark. Dependencies are loaded in build order with a 64-crate, 500-file and 8 MiB budget. Dependency edits take effect on disk at the next explicit check. A dependency file may resolve through a symlink inside the workspace. The active crate rejects symlinks, nested packages and ambiguous roots. See the [supported BUILD subset](trial-dependencies.md#supported-build-inputs). The server sends only selected sources and the open crate snapshot to the driver. The runtime standard interfaces must match compiler ID `178810e5606b0129` from the pinned release.

### Mac with Docker

Extract the driver as above or adjust the path for your own build. With a running Docker daemon that supports Linux amd64, run the following from the Sidefang checkout.

```sh
docker pull --platform linux/amd64 debian:bookworm-slim
export SIDEFANG_LINUX_BINARY="$HOME/.local/share/rattle-lsp/drivers/v0.8.0-beta.2/sidefang-driver"
chmod +x "$SIDEFANG_LINUX_BINARY"
export SIDEFANG_DRIVER="$PWD/tools/driver-docker.sh"
```

Keep the extracted `stdlib/` directory beside the driver. The wrapper mounts the executable and its optional standard interfaces read-only and disables networking. Each client starts its container on the first explicit compiler request. Workspace dependency sources travel over stdin without a workspace mount.

## Impact proof boundary

The TypeScript index builds edges from source positions and import paths. The Rattle guest traverses them breadth first. Its `root_queue` and `discover` contracts tie initialization and the parent and queue update to AnTT. If the current queue is sound, the parent belongs to it and the edge exists, the resulting queue is sound. The host also checks that an emitted parent was already reached and the edge exists. The parser, traversal loop, shortest-path claim and completeness of the source index remain outside those proofs. See the [worked example and coverage matrix](self-hosting.md).

## Compiler evidence

The Infoview keeps several kinds of evidence separate.

- The portable index supplies inferred links and function ranges. The [Rattle driver](../driver/src/main.rt) reads the typed body, solves borrows and asks the upstream derivation for named compute, call and loop steps. It maps expansion sites back to source where possible. [The host](../operations.ts) accepts a step only when source path, function header, unique goal name, reported line and a valid UTF-8 range agree. It converts spans to UTF-16, chooses the innermost operation at the cursor, and finds a return position that selects that same operation. Unmatched, unnamed, closure, coroutine and ambiguous steps may have only a line or no position. A count is the number reported for that step in this trial.
- The [reader](../goal-reader/src/main.rt) reconstructs facts from the compiler's deltas. Its total withdrawal function implements an [AnTT stable filter](../goal-reader/specs/Lib.antt) with a [loop invariant](../goal-reader/proofs/Invariants.antt). The contracts cover removing a list of names and replacing a fact after decoding. The spec proves that removing one name twice is idempotent and that two consecutive updates to one name keep only the latest value. The `step` contract and AnTT replay lemmas also cover owner isolation, latest replacement, withdrawals and the counterexample continuation state. Parsing, label extraction, multi-name splitting, counterexample interpretation and I/O remain outside those contracts. Protocol v2 retains goals without source lines and manual Entry obligations. Missing-source reports cannot supply automatic links.
- Trials run in a serialized queue with an eight-entry cache keyed by file, owner and mode for the current inputs. Snapshot changes invalidate queued and running trials. Generated trials omit ordinary app proof answers from both the directory and cache key. Only completed generated trials may survive an edit, after comparing the remaining inputs and toolchain identity. The Invariants and Impls files and subtrees stay in the key. Remaining-goal trials include answers. Explicit verification bypasses the cache. When a panel moves to another function, a queued trial can be skipped unless another panel or explicit caller still needs it. A cold request builds dependency interfaces and contracts. Later trials can reuse one [bounded bundle](trial-dependencies.md) across active-crate edits. Each theorem process runs in a separate sandbox. The contracts step uses only the pinned standard library names from the toolchain, following upstream `bazel/proofs.bzl`. Workspace names cannot shadow these libraries. A trial may omit callees and never produces a success bar.
- Verification runs the pinned theorem step without trial or function filters and requires a fresh nonempty theorem file. The output is temporary. The result is conditional on the supplied contracts, standard artifacts and compiler selection. It does not verify the dependencies, every source line or the final executable. Editor changes clear the bars. Changes outside Neovim are checked on the next request.

### Linking one observation

The editor links a goal to its answer through a [trial observation](../observations.ts). A link belongs to a server revision, crate, source file, owner and mode. Its occurrence is the row in that trial's ordered timeline. Only a unique name within the owner with an in-scope source line can acquire a link. A changed selection, revision or answer invalidates it. A unique typed step adds a range and a reverse anchor only where the cursor can select the same step. When several steps share a range, or the pinned driver reports a macro label containing `!`, keep the line-level fallback. Several obligations sharing one actual call can still be selected separately.

The observation is local to this snapshot. It is not an identifier supplied by the proof generator. See [the labeled examples](research/operation-links.md) for the distinction between an expression, a line and a source-level suggestion.

### Snapshot and verification state

A snapshot number is local to the server process. The host gives each function a positive ordinal within that snapshot and reserves zero for the crate. The [Rattle engine](../engine/src/main.rt) receives the current revision and owner, the issued revision and owner, the event, the attachment flag and a count. For trials the count is the number of goals at the selected location. For a theorem it is one only when the fresh artifact check succeeds.

| Event | Permitted evidence |
| --- | --- |
| Edit, superseded request or mismatched owner or revision | Invalidated |
| Function trial | Generated, remaining or empty |
| Temporary replacement | Preview |
| Explicit check of the crate | Failed, detached or current crate theorem |

[AnTT](../engine/specs/Lib.antt) proves that accepting a crate theorem requires equal revisions, identical crate owners, the explicit verification event, an attached workspace and one artifact. It also proves that an empty trial, a detached check or a preview cannot grant this state. The total Rattle function implements the decision and has separate freshness, scope and artifact contracts. The [parity suite](../tools/parity.ts) compares the native and Wasm programs. The [editor test](../test/feedback.lua) checks an edit followed by an empty remaining trial.

The host still owns snapshot collection, the owner map, process identity and the check for a fresh theorem. Neovim clears signs on edits and invalidates old receipts when a subsequent query observes different inputs. The next strict query also checks the [installation identity](adr/0006-checker-lifetime.md), including compiler and logic manifest metadata, even if the open files are unchanged. Neither the transport nor the Wasm backend carries a formal equivalence proof.

### Goal exploration

`proofline/goals` returns the current line, a compact list of obligations in source order and a graph revision. The timeline compares fact names between adjacent entries. The panel compares complete terms in two goals from the same response. Given terms and assumptions stay separate. Comparison uses exact printed text, including whitespace. A replacement removes the old term and adds the new one. Neither order implies runtime control flow.

The host sends owner names and complete JSON-quoted strings in `@context` requests. For large inputs each request covers up to 16 distinct terms and 16 occurrences of each term per side. Equal occurrences of the same rank always travel together. The [Rattle engine](../engine/src/main.rt) cancels the first remaining equal term for each selected occurrence. The [AnTT contract](../engine/specs/Lib.antt) and [loop invariants](../engine/proofs/Invariants.antt) establish conservation for any term weight, including each term's multiplicity. Within an owner no term is both added and removed. Different owners share nothing.

These guarantees start with the two lists passed to the native function. Encoding, grouping, owner attribution, display order and native-to-Wasm equivalence remain outside the proof. [Protocol fixtures](../tools/parity.ts) check native and Wasm responses against expected rows. [Host tests](../test/diff.test.ts) check reconstruction and [Neovim tests](../test/goals.lua) exercise real compiler facts and the panel.

`proofline/explore` checks the revision before looking up source references, declaration names or search candidates. Local fact inspection uses the trial text. Source references need a unique matching record field or named answer in the resolved owner. The focused panel requests a summary for the selected field. It groups explicit binder projections separately from local or imported helper candidates. The dependency tree follows written references and limits recursion. Each expansion uses a zero-based path in one graph revision and requests one level at a time. A branch stops at cycles, ambiguous declarations or eight levels. Each response has at most 80 entries and reports truncation. Cached driver results describe a previous response for matching inputs. Process status is shown separately. It does not reconstruct a kernel proof term. Search ranks current-crate declarations and matches a bounded fragment of written types, without normalization or unification. These operations never promote a trial to a proof verdict.

The [field experiment](research/field-dependencies.md) compares written inputs with one pinned module’s printed terms outside the editor. [ADR 0007](adr/0007-field-evidence.md) sets the evidence required to add that information to the explorer.

## Proof editing

`proofline/pair` opens an existing answer or the corresponding source location. Within a created pair, the inactive window follows matching goals in the same file. Pinning freezes updates. [Local completion](../answerScope.ts) and hover can find explicit lambda parameters, simple let bindings and answer parameters from source alone. The local list respects shadowing and withholds guesses in unsupported syntax. Completion and hover for the fields of an answer binder require a completed, matching generated trial. They never start Docker on their own. Nested record projections come from the goal's reconstructed facts. Ambiguous fields and possible shadowing suppress suggestions.

When a typed step has no matching field, [the draft planner](../scaffold.ts) accepts a narrow source shape. It requires an attached crate, one matching public record with a direct `-needs` import, a supported proof module, complete field delimiters and no conflicting answer. It places a fresh named hole at the end of the record. The hole stands for the entire field because the report does not encode binder arity. The editor checks the text digest, both cursors, buffer identity and editability, and asks the server to recompute the proposal after explicit selection. This is an unsaved edit. The checker determines its expected type.

`proofline/goals` in remaining mode can publish a checker diagnostic when the path, line excerpt and Unicode marker agree with the submitted snapshot. The editor orders the reported holes by file and position, retains matching excerpts, and rechecks the revision before a cross-file jump. Opening an identical disk file leaves the revision intact. Edits change it. The list covers the selected trial and may omit holes that the checker never reached.

`proofline/suggestions` lists source bindings followed by earlier declarations in the current file with explicit types. Each suggestion is editable before preview. [ADR 0004](adr/0004-candidate-evidence.md) describes which evidence permits a diagnostic at the candidate, a report of other holes or an inconclusive result. The [checker experiment](research/interactive-checking.md) reproduces suppressed diagnostics.

`proofline/try` requires exactly one reported hole under the cursor. It overlays one candidate on an in-memory copy and runs a fresh crate theorem check. It shares no proof verdict with the original buffer. Success permits one optional editor change. A renamed buffer, stale request, detached client or changed cursor discards the edit. A new verification of the edited crate is still explicit.

[Latency measurements](research/check-latency.md) distinguish cursor navigation, trial diagnostics and theorem checks. Inside a completed function, a cursor-only burst waits 35 ms before a request. An edit, a diagnostic or a different scope keeps the 120 ms delay. A newer request supersedes older responses.
