# Which inputs can survive a proof edit?

[Issue #37](https://github.com/Maokami/sidefang/issues/37) · [ADR 0006](../adr/0006-checker-lifetime.md) · [Baseline](incremental-checking.md)

Start with immutable inputs to the Rattle resolver. Give every trial a fresh project and run the existing multi-root checker. This preserves the path to the ordinary checker while testing whether repeated archive scans and folder indexing are worth avoiding. Keeping elaborated modules alive would require further work inside AnTT.

The [experimental patch](../../research/retained/inputs.patch) targets the Rust facade at [3237c1496](https://github.com/anthropics/rattle/tree/3237c1496bb7566637d2bacf51c67d8c984d4e56). Sidefang does not apply it. No worker, language binding or editor setting is installed. Both new integration tests passed on Apple silicon and Linux amd64. The patched Linux facade passed both full suites. A built-in cache test failed on macOS with and without the patch. Whole-trial diagnostic parity, worker memory and speed remain untested.

## Why the IDE session cannot stand in for Rattle

Source references below are relative to that pin. The facade lives under `rattle/compiler/antt-facade/src` and the AnTT session under `antt/crates/antt-elab/src/session`.

* `checks.rs:944–949,1060–1081` runs `check_modules` with the host resolver on `Road::Alone`. Its kept-text mode spans attempts within that call. `held.rs:115–158` admits a narrower IDE configuration. It requires `Taken::Mounted`, recording info, no carried output, no parallel places, empty lower caches and no host passes. A plugin mount in the resolver does not imply this interface policy.
* The facade's `check.rs:409–480` orders checked folders before interface archives in `cache_below`, builds host passes from homes and stand-ins, configures threads and selects `LinkedBy(records)` when leaving nothing or `Unlinked` when exporting or building a cache. Removing these options to make the IDE session eligible changes the check.
* `check.rs:514–535,568–650` derives roots, adds a final library when needed and builds `WithPlugins` over held texts, hashed folders and a project-specific mount layout. It drains libraries into plugins. A retry uses `Arc::into_inner` to recover ownership. An extra retained library handle could break the retry. Rebuild the resolver each time, including import visibility, file IDs and generated modules.
* Keep `check.rs:152–326` intact. It checks shadowing, divides modules, retries joined layers and wider mounts, checks successful retries in a new directory when required, handles faults, verifies input integrity and assesses verdicts, roots and axioms. A trial does not link the functions' proofs (`rattle/compiler/proving/prover/src/theorem.rt:421–471`).

## The proposed ownership boundary

| Lifetime | Owner and contents |
| --- | --- |
| One validated generation | A bounded set of `FrozenInterface` values, each holding its records, floors, homes and one shared archive. One `FrozenFolder` per admitted logic folder holds the library name and an immutable `Arc<Texts>`. |
| One trial | New Rattle inputs, selections, macros, declarations, locations, generated pieces and current source texts. Build a new `Project`, including its own `Hashed.changed` flag and scratch cache. |
| One attempt | Root list, libraries, resolver, `Below` order, passes, checker tables, verdicts and diagnostics follow the existing facade. Share the immutable archives through the ordinary `Arc<Interface>` slots. |

The bridge would replace two calls at their original positions.

1. In `rattle/compiler/proving/prover/src/prover.rt:114–132`, keep `add_folder`, axioms, level setup and checked-cache registration. Replace only the matching `hold_folder` with `hold_frozen_folder` after validating the logic manifest and file list. `check/hashed.rs:54–110` must still compare files read from disk and report changes. Sharing a whole `Hashed` would share a sticky error.
2. In `proving/prover/src/contracts.rt:265–286` under `rattle/compiler`, keep contract order, each step's `Later` flags and earlier splits. Substitute `add_frozen_interface` only for the corresponding `add_stored`. The patch shares the existing head-installation logic, including conflicts, shared libraries and passed-on homes. Each new project takes the records and merges its own copies of floors and homes.

For admission, check the range and records against the remaining input budget, use `Stored::open` and `Head::read` with the expected checksum, and read every body block through the existing checked reader before sealing the archive. This includes unused parts. A frozen body holds no file descriptor and keeps the stored reader's small-part lending threshold. On any refusal use the ordinary stored path with all its checks. Never omit a dependency. Only admit data from a validated immutable snapshot. A frozen archive cannot observe a later change to its original file.

### Size matters

On the pinned local installation the seven standard contract files total 981,696,157 bytes. Their interface bodies alone account for **925,239,786 bytes (882.38 MiB)**. Core and std alone account for 487,804,331 and 400,969,387 bytes. These are format lengths, not resident memory. The input budget limits admitted encoded bytes. Decoded indexes, cloned metadata, scratch space and active checks cost extra. Begin with small archives under a cumulative budget and measure retained and peak memory before admitting larger ones.

## Conditions for a trial worker

* Pin the installation generation separately from source versions. Replace it on compiler, reader, adapter, theorem arguments, target, logic, checked-cache or manifest replacement, including a same-release reinstall. Match ordered roots, flags, library mappings, graph, dependency sources, direct interfaces and transitive contract inputs. Preserve `cli/rattle/src/proofs.rt:231–309,659–786` under `rattle/compiler`, including input checks, `.below` companions and restored records. An archive checksum alone does not identify a build. Rebuild on unknown identity.
* Bind the request ID, generation, workspace revision, URI, version, exact snapshot, mode and selected root to each reply. Recompute the whole written and generated project for each edit, even if the dependency inputs match. Reject superseded replies. Wait for cancellation and cleanup acknowledgement before reuse. On timeout, panic, damage, failed cleanup or memory overflow, discard the worker and its writable cache. Keep verification, candidate application and trace capture on their fresh paths.
* Do not loop the CLI. `cli/rattle/src/proofs.rt:388–390` and `proving/prover/src/theorem.rt:207,465–467` deliberately forget request allocations. `base/src/item/claims.rt:19–36` uses a process-wide set-once log. Calling `start_claims` again cannot reset it. Trials skip the theorem writer, so this observation does not demonstrate a wrong trial diagnostic. Isolate the Rattle host per request until teardown and ID accounting are request-scoped. The facade also frees data asynchronously (`check.rs:383–391`). Bound and join cleanup on a suitable stack before acknowledging quiescence.
* A separate Rust process would need a way to replay all host inputs. Neither an opaque project handle nor a resolver can cross that process boundary directly. The patch tests the seam inside the facade only. Proceed to a worker only if phase measurements justify an upstream host change.

## Reproduce the source check

Use a local upstream Git repository containing the pin and Rustfmt with edition 2024 support. Omit `PROOFLINE_TOOLCHAIN` to skip the optional installed size calculation.

```sh
RATTLE_ROOT="$HOME/projects/rattle" \
PROOFLINE_TOOLCHAIN="$HOME/.local/share/rattle-lsp/toolchains/3237c1496" \
python3 research/retained/check.py
```

The script applies the patch to a temporary Git archive and parses the seven changed Rust files. The size calculation reads the tail length from the last eight bytes and the hexadecimal header length from the interface, following `rattle/compiler/cli/src/disk.rt:308–319` and `interface.rs:204–245`. It does not validate the installation.

## Native facade checks

On Apple silicon with APFS, point `ANTT_HOME` at an existing offline AnTT installation with its Cargo registry, debug target and `nightly-2026-08-15-aarch64-apple-darwin` toolchain. The [replay script](../../research/retained/native.py) clones the registry and target into a temporary directory. It exports the pin, applies the patch and adds a temporary Cargo package for the Bazel facade with the six path dependencies from its BUILD file. Only that package is added to the exported lockfile. Cargo runs offline with `--locked -j1` and one test thread. Recompiling dependencies can still take tens of minutes.

```sh
export RATTLE_ROOT="$HOME/projects/rattle"
export ANTT_HOME="$HOME/.local/share/rattle-lsp"
python3 -B research/retained/native.py         # two new tests
python3 -B research/retained/native.py --full # both suites and the unpatched control
```

The local run used that manifest and lockfile, with these commands in the temporary AnTT workspace. The first command stopped after the failing suite, so the second ran the linking tests separately.

```sh
cargo test --locked --offline -j1 -p antt-facade --test linking --test checked_folders -- --test-threads=1
cargo test --locked --offline -j1 -p antt-facade --test linking -- --test-threads=1
# After reversing inputs.patch in the temporary export
cargo test --locked --offline -j1 -p antt-facade --test checked_folders -- the_cache_has_the_hashes_and_the_built_in_modules --exact --test-threads=1
```

* `linking` passed 12/12. The new `frozen_inputs_match_stored_on_success_and_refusal` rejects a short budget, incomplete records and a corrupted body. After removing the backing file it reuses one snapshot across three projects and compares exported bytes or the first error against stored-input checks in separate caches.
* `checked_folders` passed 3/4. The new `frozen_folder_keeps_the_change_flag_local_to_each_check` checks a folder, refuses changed contents and accepts the original contents again with the same immutable input in a new project.
* The existing `the_cache_has_the_hashes_and_the_built_in_modules` failed at `checked_folders.rs:112` on **both** the patch and the unmodified pin. The control used the same Cargo target, after verifying that all seven restored files matched the Git blobs. Both lacked `records/built-in`. AnTT gates the prelude cache on `build_is_identified()` (`session/prelude.rs:163`). The pin checks for an ELF build ID via `/proc/self/exe` (`antt-elab/src/artifact.rs:455–461,543–545`), unavailable on this Mac. The full replay intentionally reports a nonzero exit for either failure.

Cargo warned on both builds that `rust-objcopy` could not find `libLLVM.dylib` to strip debug information. Both binaries executed. The initial 26m06s build and its memory use included recompiling AnTT. These tests measure neither retained worker performance nor Linux cache behavior.

## Linux cache comparison

From Apple silicon, set `CHECKER_BUILD` to an existing directory with `cargo/registry` and `rustup/toolchains/nightly-2026-08-15-aarch64-apple-darwin` including the `x86_64-unknown-linux-musl` standard library. Docker needs a local amd64 `debian:bookworm-slim` image.

```sh
RATTLE_ROOT="$HOME/projects/rattle" CHECKER_BUILD=/path/to/checker-build \
  python3 -B research/retained/native.py --linux
```

The script clones the registry and Rust toolchain on APFS and builds only the two test binaries and their dependencies in a fresh target directory. It uses Cargo `test --no-run --locked --offline -j1`, with optimization, debug info and incremental compilation off. The first link needed a local symlink to the nightly's own `libLLVM.dylib`. The script sets it inside the clone before invoking `rust-lld` with `--build-id=sha1`. Both binaries had a GNU ELF build ID.

Each suite ran once in a separate read-only container with one CPU, 3 GiB of memory, no network, the test directory mounted read-only and a private 512 MiB temporary filesystem. Both suites ran all their tests, including the built-in cache assertion that failed on macOS.

| Patched suite | macOS arm64 | Linux amd64 |
| --- | ---: | ---: |
| `linking` | 12/12 | 12/12 |
| `checked_folders` | 3/4 | 4/4 |

These are facade checks with different test profiles. They establish no speedup for a retained worker. The Linux run used neither a release compiler nor an editor session.

Before enabling any worker, compare **all** diagnostics and identities with fresh Linux trials, including earlier declarations, dependencies, replacements and cancellation. Repeat the [benchmark](incremental-checking.md#reproduce) with at least 30 edits per fixture, phase timings, error counts and worker memory. Keep the fallback until both fixtures pass correctness controls and p95 is under one second.
