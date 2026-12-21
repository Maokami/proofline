# Proofline design

## Decision

Ship the cross-language resolver as [Rattle source](../engine/src/main.rt) and a matching WebAssembly module. Keep one Node process running the TypeScript host for JSON-RPC, incremental text sync, indexing, UTF-16 source ranges and Neovim requests. This lets Apple Silicon users run the same resolver without installing the Linux compiler. Keep upstream AnTT in charge of standalone project diagnostics.

## A query from end to end

1. The host masks comments and literals, pairs delimiters and collects functions from the crate and unsaved buffers. In vec/app it sends the path `impl Node::sum` to the Rattle program.
2. Rattle normalizes that path to `impl-Node-sum`. The host passes proof signatures and potential owner prefixes, preserving duplicate sites. Rattle matches whole suffixes, including `-needs`, `-given`, helper requirements and named goals. It folds matching candidates with `decide`. Zero means absent, 255 ambiguous. Only a unique result creates an owner edge.
3. Inside that proof, Rattle classifies `overflow_add-total` as an addition to `total`. The host searches the associated function for a single matching compound assignment. Two matching statements give no inferred jump. Invariant lookup similarly scopes fields to the associated given record. Proof fields are recognized from simple lambda assignments.
4. Standard definition and hover expose inferred origins. The custom requests `proofline/related` and `proofline/impact` take TextDocumentPositionParams and return Location arrays extended with `kind` and `label`. The latter follows direct references into Rattle contracts and lists the corresponding proof candidates. It does not traverse a call graph.

The [host](../engine/host.ts) exposes byte streams for batches of tab-separated names and a few runtime operations. The guest has no workspace handle. The host invalidates its graph when a scanned document changes. The source index is bounded and lexical. Missing files, different compiler naming rules and shadowing can all affect results.

## What is checked

[AnTT](../engine/specs/Lib.antt) defines merge on natural numbers and proves both identities, collision, absorption and associativity. The Rattle contracts tie the byte decision to merge and specify exactly which states are unique. The native build uses the default proof tactic with `--proved`. The string parser, candidate enumeration, location mapping and compiler backend are outside these specific theorems. An incomplete candidate list can still produce a misleading unique match.

Run the independent spec check from the project root with a matching AnTT checkout and executable.

```sh
ANTT_ROOT=../rattle/antt ANTT_BIN=antt bash tools/check-spec.sh
```

On x86-64 Linux with Node, git, curl, zstd and standard build tools, use an empty directory.

```sh
npm ci --ignore-scripts --include=dev && npm run build
work=$(mktemp -d)
bash tools/build-engine.sh "$work"
cmp "$work/proofline.wasm" engine/proofline.wasm
```

The [build script](../tools/build-engine.sh) pins the [Rattle revision](https://github.com/anthropics/rattle/tree/3237c1496bb7566637d2bacf51c67d8c984d4e56), checks hashes of the third-party [rattleup](https://github.com/mikamika06/rattleup) distribution and compiler, and builds the [rattle-wasm backend](https://github.com/mikamika06/rattle-wasm/tree/eddf482896cb6552ec5566c951a60f856d181f8c). It trusts the supplied toolchain and library artifacts. The WebAssembly path is a separate compilation. CI compares native and Wasm answers with expected results and compares the rebuilt module byte for byte with the shipped file. These checks provide regression evidence only. No end-to-end correctness theorem is claimed.

## Compiler session

On Linux x86-64, run the engine build above, then run the following with Cargo installed.

```sh
bash tools/build-driver.sh "$work"
PROOFLINE_DRIVER="$work/proofline-driver" nvim src/lib.rt
```

The build reads the pinned compiler's Bazel library lists and generates the assembly table with AnTT. The driver uses `--unproved`. It holds an incremental upstream `Session` over a memory filesystem. The host serializes checks, sends changed files and removals under `src/`, normalizes CRLF and rejects stale replies. The source index's size and nesting limits apply. Compiler diagnostics use byte spans, translated to UTF-16 for Neovim. A check does not verify AnTT obligations.

For a small source dependency, use an executable wrapper such as the following. List dependencies first, in build order. Their exported interfaces and layouts are read once at startup. Restart the client after changing them. Use only trusted paths. The adapter never reads driver commands from the workspace.

```sh
#!/bin/sh
exec /absolute/path/proofline-driver helper=/absolute/path/helper/src/lib.rt
```

The active crate is named `app`. All listed dependencies are visible to it. Calls through a trait identify the trait method, without selecting a concrete implementation. Indirect calls, nested expansion mapping, build features, generated sources and automatic standard library imports remain outside this adapter.

### Mac with Docker

Use the Linux binary from a successful matching engine CI run or your own build. With a running Docker daemon that supports Linux amd64, run the following from the Proofline checkout.

```sh
docker pull --platform linux/amd64 debian:bookworm-slim
export PROOFLINE_LINUX_BINARY=/absolute/path/proofline-driver
chmod +x "$PROOFLINE_LINUX_BINARY"
export PROOFLINE_DRIVER="$PWD/tools/driver-docker.sh"
```

The wrapper mounts only the executable, read-only, and disables networking. Each client starts its container on the first explicit compiler request. No workspace directory is mounted. This wrapper supports the active crate alone.

## Impact proof boundary

The TypeScript index builds edges from source positions and import paths. The Rattle guest traverses them breadth first. The host accepts a parent only if it has already been reached and the edge exists. AnTT's `extend` proves that this step preserves reachability. It does not establish completeness of the index, correctness of macro expansion or equivalence of the implementation to the model.
