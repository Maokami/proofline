# 0003 · Preserve verified compiler inputs and pin the backend by commit

**Status** Accepted

**Date** 2026-12-24

**Tracking** [Restore compiler downloads and the Wasm build](https://github.com/Maokami/proofline/issues/35)

## Context

The [first engine run for the focused workbench](https://github.com/Maokami/proofline/actions/runs/51506862130) received HTTP 404 at the original rattleup URL. The backend repository also became inaccessible at its original location. Rebuilding the driver, proving the Rattle tools and installing goals all depend on those inputs. A newer compiler can change diagnostics, proof artifacts and the MIR accepted by the Wasm backend.

## Decision

Keep [Rattle 3237c1496](https://github.com/anthropics/rattle/tree/3237c1496bb7566637d2bacf51c67d8c984d4e56) and [rattle-wasm eddf482](https://github.com/kvnloo/rattle-wasm/tree/eddf482896cb6552ec5566c951a60f856d181f8c). Fetch the backend from a public fork and require both checkouts to match their full pinned IDs. Preserve the Linux x86-64 community distribution as a [separate build dependency](https://github.com/Maokami/proofline/releases/tag/toolchain-3237c1496-r1).

The [previous installer](https://github.com/Maokami/proofline/blob/v0.5.0/tools/fetch-toolchain.sh) pinned the original archive, compiler and file manifest. The archive itself was unavailable. We checked an installed copy against that same manifest, packaged just the manifest, its 8,577 regular files and 51 internal relative library links, and normalized tar metadata. This includes the original license, notices, BUILD-INFO and checked library artifacts. The locally built goal reader is excluded. Recompression changed the archive digest.

The [installer](../../tools/fetch-toolchain.sh) now checks the compressed archive before extraction. It verifies the original manifest digest, every listed file and the original compiler digest before installing a new tree and on reuse of an existing tree. The pins belong in reviewed source, independent of the checksum file hosted with the asset.

## Consequences

This keeps existing installations usable. It costs roughly 1 GB per fresh download and retains the original trust in prebuilt binaries, library proofs and caches. The checks establish continuity with the pinned distribution. They give no independent bootstrap or source-to-binary proof. Install only into a trusted local directory. Moving to a different compiler or backend requires a separate compatibility review.

## Validation

Run `bash tools/fetch-toolchain.sh "$new_directory"` with a fresh path. Run it again to check reuse. A changed manifest or listed file must fail verification. Run `bash tools/install-goals.sh "$new_directory"` to build the goal reader in Docker. The Linux engine workflow checks the proved native tools, byte-for-byte Wasm equality, solver examples, driver and live editor integration.
