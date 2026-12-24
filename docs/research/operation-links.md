# How precisely can Proofline locate an obligation?

The conservative join keeps **11 exact spans, eight line-only links, zero missing and zero wrong** on **operation-links-v1**. All 11 exact expressions support both cursor selection and a reverse jump. The same pinned reader and driver produced the following baseline before the change.

## Original measurement

On **operation-links-v1**, the line reader found all 19 source lines. Joining its results to typed driver steps located **11 exact expressions**. One join returned a wider range than the written operation. All six exact results from the local probe were on repeated or multiline operations. The upstream examples alone yielded five exact spans in 13 cases.

This is a measurement of the resolver at Proofline `0f6c0c5` using Rattle [`3237c1496`](https://github.com/anthropics/rattle/tree/3237c1496bb7566637d2bacf51c67d8c984d4e56). The theorem reader emits a name and a line. The separate typed driver supplies byte spans for named compute, call and loop steps. Proofline joins those sources and chooses cursor anchors. **No compiler-issued goal ID or goal column is assumed.**

## Corpus and scoring

The [hand-labeled sites](../../test/operationCorpus.ts) were fixed before measuring. Upstream proof fields supplied the obligation names. Source lines, literal expressions, cursor tokens and repeated occurrence numbers were labeled from the source, independently of the returned ranges. Each obligation gets one vote, so `sum-requires` and `sum-smaller` count separately even though they refer to the same call.

| Crate and owner | Cases | Exact | Line only | Missing | Wrong |
| --- | ---: | ---: | ---: | ---: | ---: |
| Upstream `vec/app` · `impl-Node-sum` | 6 | 5 | 1 | 0 | 0 |
| Upstream `separate/a` · `max` | 1 | 0 | 1 | 0 | 0 |
| Upstream `macros` · `double_of_next` | 6 | 0 | 5 | 0 | 1 |
| [Local probe](../../test/corpus/operation-links-v1/src/lib.rt) · `repeat` | 6 | 6 | 0 | 0 | 0 |
| **Typed join** | **19** | **11** | **7** | **0** | **1** |
| **Same trials, reader only** | **19** | **0** | **19** | **0** | **0** |

- **Exact** requires the same file, start and exclusive end in UTF-16 coordinates, including the correct occurrence after the multibyte comment and the complete multiline expression.
- **Line only** includes a zero-width link at column zero of the correct line. Three typed links identify the entire macro invocation for operations with no literal expression at the call site. These get line credit only.
- **Missing** means no unique source link exists for a labeled obligation. A failed compiler run or a changed fixture aborts the benchmark.
- **Wrong** means a returned file, line or nonempty expression range differs from the label. Missing anchors alone do not make a span wrong.

The [driver join](../../operations.ts) put the labeled obligation in `focus` at 13 of 19 cursor sites. The emitted anchor selected the same obligation on a second query in 13 cases. Both counts include the two generated `check!` branch obligations sharing one abort call. The reader-only path scored zero on both typed checks. It can still suggest a preferred goal by source spelling. The range metric uses the entire owner timeline to avoid hiding a wrong line behind a cursor filter.

## Why a wider range matters

In upstream `rattle/tests/programs/macros/src/main.rt` line 44 the caller writes `let_double!(twice = value + 1)`. The first overflow claim concerns `args.value + 1`. The second concerns `value!.result + value!.result` from the macro body. Both typed ranges cover columns `[4, 34)` of the invocation. Neither has a unique reverse anchor. The first misses the smaller written expression, while the second has only a generated operation. A consumer should keep both goal names, withhold an exact operator jump and show the invocation line if it cannot disambiguate the origins.

The ordinary returns at `vec/app:50` and `macros:46`, the whole conditional returned at `separate/a:28`, and `prove!` at `macros:45` retained line-only links. Source-level branches here cover one joined return and a generated abort path. This small, deliberately selected corpus does not estimate project-wide accuracy or cover every form of early return.

## Conservative join

Rerunning the same fixture after withholding expansion labels and ranges shared by multiple steps produced the following results. The reader-only results were unchanged.

| Resolver | Exact | Line only | Missing | Wrong | Selected | Round trip |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Reader | 0 | 19 | 0 | 0 | 0 | 0 |
| Original typed | 11 | 7 | 0 | 1 | 13 | 13 |
| Conservative typed | 11 | 8 | 0 | 0 | 11 | 11 |

All six macro cases now link to the beginning of the invocation or return line. The two generated abort obligations lose their invocation-level cursor shortcut. They remain in the line listing. At an ordinary call with several obligations, a single typed step still supports all of its uniquely named goals. The marker `!` in the pinned driver's expansion labels is a heuristic. This experiment cannot establish that every generated step has that marker.

## Editor identity

The goal, timeline row and paired location share a `proofline.goal-link.v1` observation. Its fields include the server graph revision, trial crate, relative source file, unique owner key, generated or remaining mode, name, line and the one-based occurrence in the complete source-ordered timeline. The occurrence stays the same when the panel shows only one answer or rearranges the list. It has no meaning across revisions, modes or language-server sessions.

A repeated goal name anywhere in the same owner trial, an unlocated goal or a line outside the owner cannot acquire an observation. A repeated name can still have a source line. A unique observation alone does not establish a typed span, a written proof or a theorem verdict. The answer link requires a single matching source field. The driver must separately corroborate an operation. A delayed Workbench picker rechecks the pair before opening it. Source reference and dependency requests must return the observation issued for the current owner and revision.

## Repeat the measurement

Use a clean upstream checkout at the revision above and the [matching driver](../design.md#compiler-session) and [goal toolchain](../../README.md#compiler-goals). From the Proofline root, set `RATTLE_ROOT`, `PROOFLINE_DRIVER` and `PROOFLINE_TOOLCHAIN`. The Docker wrapper also needs `PROOFLINE_LINUX_BINARY`.

```sh
npm ci --ignore-scripts --include=dev
npm run build
node --test dist/test/operationLinks.test.js
node dist/test/operationLinks.js > dist/operation-links.json
node -p "require('./dist/operation-links.json').summary"
```

CI rejects missing or wrong links, a loss of the 11 exact matches, any exact expression without a round trip, and typed macro anchors in this corpus. The [runner](../../test/operationLinks.ts) checks the toolchain revision and each labeled file's SHA-256. It sets the workspace per fixture, runs serially and shares a generated trial across both modes. The local measurement used Docker Linux amd64 on macOS. Results cover source links only. The trials do not verify a theorem or an executable. Reuse the same exported `corpus`, `expected` and `classify` for another resolver, and report its results separately.
