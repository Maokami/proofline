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
