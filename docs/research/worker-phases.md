# Timing AnTT inside a Rattle trial

[Issue #37](https://github.com/Maokami/sidefang/issues/37) asks where the time goes between an edit and a fresh diagnostic. The [installed CLI experiment](incremental-checking.md) measured a scheduler that groups judging and loading together. This experiment instruments the work inside the embedded checker. It leaves the installed CLI, its cache and the editor unchanged.

## What the two trials showed

On the Apple M4 Mac with macOS 26.2, Docker ran the pinned Linux amd64 userspace under translation, two CPUs and 3 GiB per container. No other containers were running at the start. For each fixture the [probe](../../research/checker/probe.py) inserted `?target` into the proof, first in `Nodes.antt` at `overflow_add-total`, then in `Lib.antt` at `overflow_add-result`. The same read-only snapshot went through three separate containers in a fixed order. Each used Sidefang's production trial adapter at `89a42852`, with a timer around the selected `theorem --trial --only … --no-callees` command. Every container built its workspace dependencies afresh and started with an empty theorem cache. The elapsed times exclude that dependency build, Docker startup, goal reading and editor work.

The release used the installed checked logic and contracts. Both development trials used the same experimental executable, first without recording, then with `SIDEFANG_PHASES=1`. The seven standard-library interfaces matched the release byte for byte. This build checked its own logic and generated new standard-library contracts in a separate tree because AnTT ties cached artifacts to the build. Each run exited 1 with the expected hole. Raw diagnostic bytes matched the fresh release run for the same input. This comparison covers two hole diagnostics and provides no proof verdict.

| Crate | Release ms | Development ms | Recording ms | Inside check_modules ms | Outside ms | Diagnostic SHA-256 prefix |
| --- | ---: | ---: | ---: | ---: | ---: | --- |
| vec/app | 7127.975 | 11930.867 | 9715.760 | 3629.187 | 6086.573 | `e7c6626055fc` |
| separate/c | 5183.060 | 10785.214 | 11518.436 | 4051.447 | 7466.989 | `3fd9b2d90b48` |

These are single observations. Recording coincided with a shorter run on vec/app and a longer one on separate/c. The release has a different backend and optimization profile. These numbers cannot establish instrumentation overhead, a speedup, release phase proportions or a p95. The largest observed cgroup peak over the six entire containers was 2,124,402,688 bytes.

Each recorded trial entered `check_modules` once. The instrumented AnTT `parse_module` calls used less than 1 ms of CPU in each case. Declaration admission consumed about 845 ms and 883 ms of CPU across the three observed threads. On-demand loading consumed about 310 ms and 408 ms. These are distinct instrumented scopes. The coordinator also spent 1.11 s and 1.30 s of CPU outside narrower scopes **within** the check. Adding thread wall times would double-count concurrent work.

<details>
<summary>Exclusive per-thread counters for the recording runs, in milliseconds</summary>

| Crate | Local thread | Phase | Calls | Wall ms | CPU ms |
| --- | --- | --- | ---: | ---: | ---: |
| vec/app | coordinator 12 | admit | 27 | 312.101 | 283.559 |
| vec/app | coordinator 12 | cache-read | 129 | 43.817 | 5.832 |
| vec/app | coordinator 12 | coordinator | 1 | 3218.318 | 1109.007 |
| vec/app | coordinator 12 | load-demand | 111 | 54.951 | 34.251 |
| vec/app | worker 14 | admit | 28 | 255.731 | 249.597 |
| vec/app | worker 14 | cache-read | 1066 | 383.395 | 52.362 |
| vec/app | worker 14 | generated | 8 | 298.645 | 96.159 |
| vec/app | worker 14 | load-demand | 12 | 23.119 | 17.654 |
| vec/app | worker 14 | parse | 3 | 0.036 | 0.035 |
| vec/app | worker 14 | walk | 13 | 13.122 | 10.651 |
| vec/app | worker 17 | admit | 212 | 343.963 | 312.085 |
| vec/app | worker 17 | generated | 11 | 132.533 | 106.168 |
| vec/app | worker 17 | load-demand | 52 | 604.117 | 258.519 |
| vec/app | worker 17 | parse | 6 | 0.702 | 0.698 |
| vec/app | worker 17 | walk | 15 | 96.305 | 59.296 |
| separate/c | coordinator 12 | admit | 27 | 346.954 | 321.531 |
| separate/c | coordinator 12 | cache-read | 71 | 21.659 | 3.595 |
| separate/c | coordinator 12 | coordinator | 1 | 3675.924 | 1304.381 |
| separate/c | coordinator 12 | load-demand | 117 | 6.910 | 5.773 |
| separate/c | worker 14 | admit | 59 | 402.678 | 380.796 |
| separate/c | worker 14 | cache-read | 1128 | 454.734 | 72.547 |
| separate/c | worker 14 | generated | 6 | 38.191 | 27.471 |
| separate/c | worker 14 | load-demand | 31 | 399.280 | 141.942 |
| separate/c | worker 14 | parse | 1 | 0.161 | 0.160 |
| separate/c | worker 14 | walk | 7 | 46.451 | 12.554 |
| separate/c | worker 17 | admit | 94 | 192.779 | 180.283 |
| separate/c | worker 17 | generated | 18 | 484.061 | 234.026 |
| separate/c | worker 17 | load-demand | 36 | 451.900 | 260.095 |
| separate/c | worker 17 | parse | 5 | 0.213 | 0.210 |
| separate/c | worker 17 | walk | 23 | 46.939 | 39.255 |

</details>

The residual includes process startup, teardown, trace flushing and work preparing and consuming the check. The [Rattle follow-up](#following-the-rattle-caller) measures those boundaries in a separate run. This probe leaves the one-second objective open. It provides no persistent checker, cross-edit reuse or change to candidate acceptance.

## Method

Use an isolated export of [Rattle 3237c1496](https://github.com/anthropics/rattle/tree/3237c1496bb7566637d2bacf51c67d8c984d4e56). Generate the assembly listing with the matching native AnTT CLI. Use the installed Rattle compiler to build the 209 compiler crates once with the baseline backend, serially, plus shims and the import table. Cross-compile the patched Rust image for Linux x86-64 musl, then use the installed linker to join the objects to that image. This skips the self-hosted bootstrap and its optimization passes. The experimental compiler is unproved and has a different build identity.

The [instrumentation](../../research/checker/instrument.py) changes only the exported AnTT sources. It brackets `session::check_modules`, called from Rattle's `compiler/antt-facade/src/check.rs`. Each scope records elapsed nanoseconds with `Instant` and CPU nanoseconds with Linux `CLOCK_THREAD_CPUTIME_ID`. A child scope's inclusive time is removed from its parent **on the same thread**. An assertion rejects overlapping checker sessions. The consumer reconciles the sum of the coordinator's exclusive spans with its inclusive time for each call. Rust thread IDs belong to one process. Wall times from simultaneous threads overlap, so their sum cannot predict elapsed trial time.

| Label | Scope under `antt/crates/antt-elab/src` | Coverage |
| --- | --- | --- |
| parse | `session/texts.rs`, `parse_module` | Tokenization, layout and full module parse |
| cache-read | `session/files.rs`, `read_for_the_visit` | Cache lookup during a module visit, including misses |
| load-whole | `session/files.rs`, `load_on_trust` | Enter an entire checked module |
| load-demand | `by_need.rs`, `bring_in` | Bring requested items into the current tables |
| admit | `session/groups.rs`, `admit_group_here` | Scoped declaration elaboration, kernel admission and reporting, including work scheduled ahead |
| generated | `session/walks.rs`, `entry::fill` call | Host-supplied module filling |
| walk | `session/walks.rs`, `make` | Remaining module walk, including scoping |
| coordinator | `session/checks.rs`, `check_modules` | Remaining coordinator time, including waits |

The probe covers these entry points only. It omits Rattle parsing and MIR construction, work outside `check_modules`, and worker activity outside the named spans. A zero or missing row cannot rule out other work. Timers, locks and logging add overhead. CPU time includes the cost of running Linux amd64 code under translation on this Mac.

## Reproduce

Use Bash on macOS with Python 3, a local linux/amd64 Debian bookworm-slim image, the pinned Rattle source checkout and toolchain, a matching Mac AnTT executable, the pinned Rust nightly and its offline Cargo dependency cache. Adjust the input paths below to your installation. Build in an empty private directory. The temporary Rust homes use APFS clones of the installed ones. Rustup downloads the target if absent. The Docker steps run with networking disabled. During artifact preparation the checker reported memory pressure for core and std and throttled parallel jobs. Both completed within the 3 GiB limit. The mounted profile is valid only with this build.

```bash
export RATTLE_ROOT="$HOME/projects/rattle"
local_tools="$HOME/.local/share/rattle-lsp"
export PROOFLINE_TOOLCHAIN="$local_tools/toolchains/3237c1496"
export ANTT_BIN="$local_tools/target/debug/antt"
export CHECKER_BUILD="$(mktemp -d)"
export CARGO_HOME="$CHECKER_BUILD/cargo" RUSTUP_HOME="$CHECKER_BUILD/rustup"
cp -c -R -p "$local_tools/cargo" "$CARGO_HOME"
cp -c -R -p "$local_tools/rustup" "$RUSTUP_HOME"
export PATH="$CARGO_HOME/bin:$PATH"
rustup target add --toolchain nightly-2026-08-15 x86_64-unknown-linux-musl
bash research/checker/build.sh
bash research/checker/linux.sh /probe/stdlib.sh
python3 research/checker/probe.py > "$CHECKER_BUILD/trials.jsonl"
python3 research/checker/summary.py < "$CHECKER_BUILD/trials.jsonl"
```

## Following the Rattle caller

A second probe keeps the same Rust image, compiler build constants and profile. It builds two modified crates in a separate APFS copy, compares the import list byte for byte and relinks. Use a **fresh empty** directory distinct from `CHECKER_BUILD` after completing the steps above.

```bash
export CHECKER_CLI="$(mktemp -d)"
bash research/checker/prepare-cli.sh
bash research/checker/relink.sh
python3 research/checker/probe.py --cli > "$CHECKER_CLI/trials.jsonl"
python3 research/checker/summary.py < "$CHECKER_CLI/trials.jsonl"
```

This private development compiler marks `check_theorem`, `prove_stated` and `check_and_assemble` as `#[unconfined]` so they can read a clock and emit timing records. It is unproved and unsuitable for installation or verifying user code. Its generated source identity cannot distinguish this instrumentation. Keep the executable and associated artifacts separate from release files. The experiment does not edit the input program's contracts or change the trial flags.

The [patch generator](../../research/checker/cli.py) uses Rattle `std::time::Instant::try_now` (Linux monotonic time). Each mark takes a timestamp before writing to stdout, so the next interval includes the previous write. The shell times the enclosing process with Bash `EPOCHREALTIME` (real time). Neither measures Rattle thread CPU. The adapter rejects incomplete or out-of-order spans and requires the expected single-hole diagnostic on stderr. Nested wall times **overlap**. In particular, `theorem` contains `assemble`, which contains `check-on`, which covers the AnTT coordinator and parallel workers.

### Second capture

The same two edits ran once per configuration in fresh containers. Docker was reserved for this run, while a separate single-job native Rust build could compete on the host. The relinked executable had SHA-256 prefix `99343a240f88` and reused Rust image `9a340f06dbb7`. Timings below describe only these runs. Do not subtract measurements from the first capture or extrapolate phase shares to the optimized release.

| Crate | Release ms | Relinked ms | Recording ms | Outside check_modules ms | Diagnostic SHA-256 prefix |
| --- | ---: | ---: | ---: | ---: | --- |
| vec/app | 8435.887 | 16630.061 | 14997.086 | 9398.504 | `e7c6626055fc` |
| separate/c | 7796.851 | 15882.761 | 25189.858 | 16199.738 | `3fd9b2d90b48` |

All six runs exited 1. For each input the three raw diagnostic streams matched byte for byte, and the SHA-256 matched the first capture. The elapsed rows in `summary.py` split the recording run into disjoint intervals. Subtract the inclusive coordinator wall time from `check-on`, `check-on` from `assemble`, and the inner intervals through `assemble` from `theorem`. The remaining shell estimate includes process startup and teardown. Do not add the per-thread rows to this table.

| Span | Scope | vec/app ms | separate/c ms |
| --- | --- | ---: | ---: |
| `start` | Load known logic and initialize the prover | 887.197 | 1586.857 |
| `open` | Open and resolve the session | 2471.000 | 5153.946 |
| `session` | Check the Rattle session | 165.591 | 410.595 |
| `mir` | Collect whole-crate MIR and elaborate bodies | 14.732 | 28.722 |
| `inputs` | Read specs, proofs and inputs | 10.860 | 18.711 |
| `contracts` | Read dependency contracts and their interfaces | 482.387 | 1196.135 |
| `interfaces` | Check for duplicate own contracts and add own interfaces | 0.100 | 0.617 |
| `authored` | Check inputs, read authored proofs and reveal hidden closures | 1046.069 | 1621.507 |
| `solve` | Solve bodies | 12.540 | 17.651 |
| `state` | State the crate | 2048.667 | 2959.785 |
| `move` | Move linked types | 1.067 | 1.177 |
| `prepare` | Prepare the proof project in `prove_stated` | 1820.430 | 2619.291 |
| `check-on-other` | `check_on` outside the AnTT coordinator | 189.409 | 273.669 |
| `coordinator` | AnTT coordinator, inclusive | 5598.582 | 8990.120 |
| `assemble-other` | Other assembly work including error explanations | 16.454 | 27.364 |
| `theorem-other` | Remaining `check_theorem` work and timer gaps | 4.815 | 14.188 |
| `render` | Render source errors | 4.129 | 9.507 |
| `shell-other` | Process time outside the CLI marks, estimated across clocks | 223.056 | 260.015 |

In these two observations `open`, `state` and `prepare` accounted for 67.46% and 66.25% of elapsed time **outside** the coordinator. Reading dependency contracts alone accounted for 5.13% and 7.38% of that time. Work in `check_on` outside the coordinator was under 0.3 seconds in both cases. These are inclusive wall costs for specific intervals, with scheduling and instrumentation overhead. They do not identify how much could be saved by caching. The separate/c recording took about 9.3 seconds longer than its unrecorded development control. The cause of the variation is unresolved.

The next useful split is in [open_for_proofs](https://github.com/anthropics/rattle/blob/3237c1496bb7566637d2bacf51c67d8c984d4e56/rattle/compiler/cli/rattle/src/proofs.rt#L149-L158). Its `resolve_for_proofs` call adds proof headers and closes definitions. The [driver](https://github.com/anthropics/rattle/blob/3237c1496bb7566637d2bacf51c67d8c984d4e56/rattle/compiler/driver/src/scope.rt#L183-L194) specifies a one-shot session that permits no subsequent edit. Reusing that mutated session across snapshots would violate the API. In [state_crate](https://github.com/anthropics/rattle/blob/3237c1496bb7566637d2bacf51c67d8c984d4e56/rattle/compiler/proving/prover/src/theorem.rt#L565-L604), distinguish header construction, processing of supplied contracts and closure inference. The [project preparation](https://github.com/anthropics/rattle/blob/3237c1496bb7566637d2bacf51c67d8c984d4e56/rattle/compiler/proving/prover/src/theorem.rt#L227-L445) span includes selection, generated goals, proof answers and invariants. Treat it as edit-sensitive until a reuse boundary is demonstrated.

## What can safely survive an edit?

A checkpoint after opening a Rattle session has two problems. Even with one worker, the [CLI starts another thread](https://github.com/anthropics/rattle/blob/3237c1496bb7566637d2bacf51c67d8c984d4e56/rattle/compiler/cli/rattle/src/main.rt#L42-L54). A fork could inherit locks owned by missing threads. A loop in the same process would have to reconstruct [consumed definitions](https://github.com/anthropics/rattle/blob/3237c1496bb7566637d2bacf51c67d8c984d4e56/rattle/compiler/driver/src/inspect.rt#L40-L46) and isolate the [global claim log](https://github.com/anthropics/rattle/blob/3237c1496bb7566637d2bacf51c67d8c984d4e56/rattle/compiler/base/src/item/claims.rt#L19-L35).

A speculative process could wait once [before the first library read](https://github.com/anthropics/rattle/blob/3237c1496bb7566637d2bacf51c67d8c984d4e56/rattle/compiler/cli/rattle/src/proofs.rt#L342-L345). Waiting until the second read is too late because the [adapter](../../tools/proof-trial.sh) passes some files under `proofs/Impls` as specs. Even perfect overlap up to that point leaves `prepare` and `check-on` in the critical path. Those two phases alone took 7.61 s and 11.88 s in the instrumented run. No checkpoint was run.

The [immutable input experiment](retained-worker.md) tests sharing a narrower set of inputs. Any worker still needs per-request ownership, fresh diagnostics and a measured benefit on both projects under [ADR 0006](../adr/0006-checker-lifetime.md).
