# Checker latency on the pinned examples

Measured on Proofline `59d8f59`, Rattle [`3237c1496`](https://github.com/anthropics/rattle/tree/3237c1496bb7566637d2bacf51c67d8c984d4e56), Apple M4, macOS 26.2, Node 26.0.0 and Docker Engine 29.2.1. The adapter ran Debian bookworm-slim for Linux amd64 on arm64 with two CPUs, 3 GiB RAM and a 512 MiB tmpfs. Other work was running on the machine. Times include scheduling noise. A maximum over three samples only describes those samples.

## What an edit costs

The cached query stayed under 11 ms across 60 navigations. For the same edited answer, reusing dependency artifacts lowered median latency by 4.6 s on vec/app and 6.5 s on separate/c. The remaining 6.7–7.4 s still misses the feedback budget.

| Operation | n per example | vec/app median / max (ms) | separate/c median / max (ms) |
| --- | ---: | ---: | ---: |
| Generated goals, cold | 3 | 11121.1 / 14204.6 | 14984.0 / 15989.8 |
| Navigate loaded function | 30 | 4.2 / 9.2 | 2.3 / 10.5 |
| Generated goals after source edit | 3 | 7827.0 / 10284.6 | 6585.5 / 6893.0 |
| Generated context after answer edit | 3 | 3.8 / 4.1 | 2.5 / 2.7 |
| Edited answer, dependencies reused | 3 | 6691.4 / 14169.7 | 7364.2 / 9395.0 |
| Generated goals after dependency edit | 3 | 11193.7 / 23831.5 | 13634.7 / 18119.6 |
| Same edited answer, dependencies rebuilt | 3 | 11267.4 / 25584.6 | 13827.0 / 14808.5 |
| Fresh theorem after restoring answer | 3 | 9640.0 / 21296.7 | 16413.0 / 20316.6 |
| Superseded in-flight request | 3 | 64.9 / 66.7 | 54.5 / 55.2 |

The 100 ms navigation target applies to an already loaded function. The 1 s feedback target requires fresh diagnostics for an edit. Showing the same generated goals after editing an answer cannot meet that second target. This benchmark times `ProofGoals.query` and `verify` through the adapter, including snapshot validation and result checks. It excludes document scanning, LSP transport, editor debounce, rendering and queue contention. Cold means an empty function cache and a dependency bundle miss with the Docker image already local. System caches were left alone.

Each round alternated `vec/app` (`Node::sum`) and `separate/c` (`main`). Both use line 47 in `src/main.rt`. Navigation alternated lines 46 and 47 and checked the full function timeline. A trailing comment in `main.rt` forced a new generated trial with the dependency bundle present. Editing the selected overflow answer to `?target` retained the generated context and forced a remaining trial. A trailing comment in `vec/vec` or the transitive dependency `separate/a` invalidated the bundle. Restoring that dependency forced a rebuild for the identical edited answer. The comment tests exercise byte-level invalidation only.

The benchmark compares the complete adapter exit code, goal-reader output after removing artifact transport rows, and compiler stderr. It rejects logs at the adapter's 256 KiB limit. SHA-256 prefixes below identify these tuples. The complete tuples are compared in memory. Generated and remaining trials select one prefix with `--trial --only … --no-callees`. Exit 1 was expected for goals and explicit holes.

| Fixture | Generated stdout / stderr bytes | Generated hash | Hole stdout / stderr bytes | Hole hash |
| --- | ---: | --- | ---: | --- |
| vec/app | 14491 / 5220 | `7e73f9e1bcb2` | 0 / 296 | `9d90af2f7dba` |
| separate/c | 1858 / 1749 | `0325cea6f98a` | 0 / 294 | `23e4e63971cd` |

After restoring each answer, `verify` rebuilt dependencies and returned the crate theorem marker with exit 0 and empty stderr. This checks compiler-selected obligations under dependency contracts. It does not check a linked executable. Cancellation started 1.2 s into another source edit and measured from invalidation until the request returned “superseded”. This measures client-visible cancellation latency. It does not measure container reclamation.

## Reusing AnTT state

The second experiment used one temporary Linux container per fixture. Each call started a new Rattle process against the same checked logic, dependency contracts and path for the edited proof. We timed only the selected theorem trial, excluding dependency creation, Docker startup and goal reading. A fresh hole control used its own output path. Each variant then started with the original answer and a new output path and alternated between the hole and the restored answer three times. The output path and its AnTT cache stayed in tmpfs within a variant. The records variant supplied all seven library contract records referenced by the pinned theorem arguments, plus the local records for `vec` or both `a` and `b`.

| Fixture | Cache | Initial ms (n=1) | Hole ms (n=3) median / max | Restored ms (n=3) median / max | Peak sampled KiB |
| --- | --- | ---: | ---: | ---: | ---: |
| vec/app | plain | 4345 | 4312 / 4357 | 4149 / 4163 | 1284 |
| vec/app | records | 4608 | 3388 / 3669 | 3201 / 3356 | 3492 |
| separate/c | plain | 5394 | 5598 / 5738 | 5662 / 5863 | 1044 |
| separate/c | records | 4964 | 6849 / 9622 | 5764 / 6066 | 3272 |

Every hole produced exit 1 with the same complete merged compiler log as the fresh hole control in that fixture, including location and excerpt. Each restored answer produced exit 0 and empty output just like the initial answer. The probe uses a different temporary proof path than the production adapter. Log hashes are comparable within each container. Repeating two answer states favors reuse. The fixed order and small samples do not establish a general speedup.

Keep the current snapshot cache for navigation. The measured bottleneck includes the theorem invocation itself. Even the fastest warm edit in this probe took over 3 s. Explicit records helped the median hole edit for vec/app and slowed it in the separate/c sample. Shared host load varied during the run. A persistent container that merely reruns this command on a stable cache falls short of the 1 s goal here. Profile compiler startup, logic loading and elaboration separately before committing to a worker protocol.

[Upstream's development rule](https://github.com/anthropics/rattle/blob/3237c1496bb7566637d2bacf51c67d8c984d4e56/rattle/bazel/dev.bzl#L15-L26) serializes access to a stable output path and discards state when logic hashes change. [Each theorem invocation](https://github.com/anthropics/rattle/blob/3237c1496bb7566637d2bacf51c67d8c984d4e56/rattle/compiler/cli/rattle/src/proofs.rt#L694-L722) opens `<output>.cache`. [The trial selector](https://github.com/anthropics/rattle/blob/3237c1496bb7566637d2bacf51c67d8c984d4e56/rattle/compiler/proving/prover/src/theorem.rt#L661-L668) can skip an export when records from every dependency are supplied. The CLI [restricts records to trials](https://github.com/anthropics/rattle/blob/3237c1496bb7566637d2bacf51c67d8c984d4e56/rattle/compiler/cli/src/arguments.rt#L360-L365). Supplying records alone does not preserve the theorem cache across disposable containers.

[AnTT trusts cached items](https://github.com/anthropics/rattle/blob/3237c1496bb7566637d2bacf51c67d8c984d4e56/antt/crates/antt-elab/src/artifact.rs#L342-L364). A trial worker would need private, bounded state, one writer, and a stable snapshot path. Partition by workspace, crate, mode, toolchain, logic, options and dependency graph with its inputs. Discard state on cancellation, corruption, resource failure or identity change. Revalidate the source snapshot before publishing results. Keep explicit theorem checks and candidate acceptance on a fresh path. Never load cache files supplied by a workspace. A long-lived compiler process with in-memory incremental analysis would need a separate upstream interface and its own correctness tests.

## Editor feedback and a second run

A headless Neovim check alternates between the two additions on lines 47 and 48 of `vec/app/src/main.rt` after the initial trial. It measures from the cursor move until **both** the selected typed step and the expanded goal in the panel buffer have changed. It includes the debounce, LSP transport and panel update. A physical display refresh is outside the measurement. Each sample requires a reused trial and driver.

| Cursor delay | Moves | Median | p95 | Max |
| --- | ---: | ---: | ---: | ---: |
| Previous 120 ms | 30 | 140.2 ms | 151.0 ms | 161.7 ms |
| 35 ms within a loaded function | 30 | 46.8 ms | 54.7 ms | 62.5 ms |

These are individual runs on the same machine. The p95 is the 29th ordered observation. Both variants coalesced a 15-move burst into one request and ignored a deliberately delayed older reply. A pending text edit or diagnostic retained the longer delay. The 100 ms target was met in this warm example.

In a second run of the adapter benchmark (three samples per edit), median remaining trials after a proof edit took 6.10 s and 5.32 s with dependencies reused, versus 8.99 s and 11.42 s with a rebuild, in fixture order. In the separate persistent container experiment, the median hole edit went from 4.40 s to 3.58 s on vec/app and from 5.05 s to 3.71 s on separate/c with records enabled. All diagnostic comparisons passed. The direction for separate/c changed between runs. These measurements do not justify adopting shared mutable checker state. [Issue #37](https://github.com/Maokami/proofline/issues/37) tracks the open one-second edit feedback goal.

## Reproduce

Use a clean checkout of the pinned upstream, the matching installed toolchain with the v2 goal reader, and a locally available amd64 Debian bookworm-slim image. From Proofline's root run the following commands serially.

```sh
export RATTLE_ROOT=/absolute/path/to/rattle
export PROOFLINE_TOOLCHAIN=/absolute/path/to/toolchains/3237c1496
npm ci
npm run build
node dist/tools/bench-check.js 3
bash tools/bench-check.sh
```

The first benchmark prints JSON lines with per-call timings and comparison hashes, followed by per-case summaries. The second prints crate, variant, edit, elapsed milliseconds, exit code, log hash and cache KiB. Both operate on temporary copies. Neither requires a running Proofline server.

For the editor measurement, also install the [matching driver](../design.md#compiler-session), set `PROOFLINE_LINUX_BINARY` to its absolute path and run the following from the checkout. The test prints timings without imposing a host-specific CI limit.

```sh
export PROOFLINE_WORKSPACE="$RATTLE_ROOT/rattle"
export PROOFLINE_DRIVER="$PWD/tools/driver-docker.sh"
nvim --headless -i NONE -n -u nvim.lua -c 'luafile test/navigation-latency.lua'
```
