# Where did this obligation come from?

[Issue #42](https://github.com/Maokami/sidefang/issues/42) · [Decision](../adr/0008-origin-producer.md) · [Wire format](../../research/report/README.md) · [Normal driver and reader](operation-links.md)

A proof author looking at `overflow_add-total` in `vec/app/proofs/Nodes.antt` can ask the compiler which Rattle statement generated it. The private compiler recorded the following values for a generated trial of `impl-Node-sum` on the pinned example.

| Observation | Value |
| --- | --- |
| Body item | `5159093794318650187` |
| Statement point | 17 |
| Source | `src/main.rt`, line 47, byte offset 1083, length 38 |
| Span | `total += self.children.at(index).sum()` |
| Displayed claim | `(loop-index.total + sum.result) < (2 ^ 8)` |
| Ordered context and claim | 14 entries and 121 graph nodes |
| Answer route | `tactic` without written answers, `whole` with the proof module present |

For the same selection and inputs, retaining the written proof changes the route even when the ordinary claim stays the same. The statement includes the entire addition. The producer does not assign that point to the two characters of the operator. Item, point, node and binder numbers belong to the observed run. The term graph retains the original claim and type roots. The workbench shows their display forms. The route says what the generator selected before the result was known. The separate verification command remains the only source of a current theorem verdict.

## Build and inspect

1. Use the [compiler setup](../guide.md) for Sidefang's supported pin. Keep the release intact.
2. Follow [the private checker build](worker-phases.md#reproduce) on a Mac with APFS and Docker, through generation of checked logic and all seven standard contracts. Keep `CHECKER_BUILD` and the matching release. The additional CLI timing patch is unnecessary.
3. Follow [the producer build](../../research/report/README.md#build-and-run). Use a fresh `ORIGIN_BUILD` and keep all three paths absolute. Use trusted, immutable inputs. Never point the normal driver or the verification command at these scratch binaries.
4. In a shell with the usual driver and upstream workspace configured, run the following from Sidefang's root.

```bash
export SIDEFANG_CHECKER_BUILD="$CHECKER_BUILD"
export SIDEFANG_ORIGIN_BUILD="$ORIGIN_BUILD"
npm run build
nvim -u "$PWD/nvim.lua" +70 "$RATTLE_ROOT/rattle/tests/programs/vec/app/proofs/Nodes.antt"
```

Open `:RattleWorkbench`, focus the panel and press `O`. After the control and producer agree, press Enter on the statement to open `main.rt` at line 47. `D` closes the inspection. Edit a proof or its dependencies and refresh the goal before requesting a new report. Start a new Neovim process with both environment variables unset to return to the standard setup.

The bridge accepts only a unique ordinary field on a current, attached body. It checks the source and dependency snapshot before and after the comparison, the schema, toolchain inputs, selected crate, owner and trial mode. A location must be inside that exact function body, align to UTF-8 boundaries and include the displayed source line. The editor converts offsets to UTF-16. A multiline span is labeled as enclosing and a projected expansion as an expansion site. Mismatches leave the normal links available. The baseline IDE does not read saved reports from disk.

## Reproduce the comparison

Use the same build and exported variables. These are local research checks. They rebuild fixture inputs and compare their digests with the captured ones. Run `sample.py` again for new timings or diagnostic comparisons. Offline replay alone cannot recover those measurements.

```bash
python3 -B research/report/test_origins.py
python3 -B research/report/sample.py
python3 -B research/report/sample.py --case vec --mode remaining
python3 -B research/report/replay.py vec-generated vec-remaining block-generated \
  inferred-generated first-generated second-generated separate-generated macros-generated probe-generated
node dist/test/originLinks.js
nvim --headless -n -i NONE -u nvim.lua -c 'luafile test/origin.lua'
```

## What the producer distinguished

For each row, the sampler ran a private control, the modified compiler with reporting disabled, then the same compiler with reporting enabled. All nine sets of three matched on exit status and complete diagnostic bytes within the set. Only the last invocation emitted the v2 stream. These are 41 ordinary records and four companions across nine observations. A repeat of an obligation in another mode is counted again.

| Fixture and trial | Ordinary | Companion | Stream bytes | Exit |
| --- | ---: | --- | ---: | ---: |
| vec/app generated | 9 | — | 51,602 | 1 |
| vec/app remaining | 9 | — | 51,593 | 0 |
| separate/a generated | 1 | — | 2,372 | 1 |
| macros generated | 6 | — | 11,627 | 1 |
| probe generated | 6 | — | 11,609 | 1 |
| block generated | 6 | manual | 28,110 | 1 |
| inferred generated | 2 | inferred | 7,034 | 1 |
| first generated | 1 | shared | 725 | 1 |
| second generated | 1 | shared | 724 | 1 |

The generated trials intentionally withhold answers. Exit 1 in these controls is expected. In the remaining vec trial the checker saw the written proof module. All nine ordinary records matched the generated trial except for their route, which changed from `tactic` to `whole`. Neither mode installs a theorem verdict in the editor.

The two borrowers are the most revealing control. The snapshot, diagnostic, point 2 and shared answer `EVENS-invariants` agree. The body item and the five-byte span identify the borrower.

| Borrower | Body item | Byte offset | Shared subject |
| --- | --- | ---: | --- |
| `first` | `17773875744389362094` | 197 | `8678026305258427567` |
| `second` | `977262656701758226` | 243 | `8678026305258427567` |

Each borrower has its own ordinary claim. The companion records the shared request and its two parts. The manual entry names `first_zero-read`. The inferred contract for `successor` includes `overflow_add-result` among its preconditions. These companions have no separate point, site, context or term root. Their missing fields stay null.

## Compare the 19 labeled sites

The [release driver and reader](operation-links.md) made 11 exact round trips and retained line precision on eight sites. This experiment asks a narrower question. Does the compiler's placed statement range match the hand-labeled expression? The [comparison](../../test/originLinks.ts) checks the same source hashes before comparing ranges.

| Program | Equal expression | Enclosing statement | Macro invocation |
| --- | ---: | ---: | ---: |
| vec/app | 5 | 1 | 0 |
| separate/a | 0 | 1 | 0 |
| macros | 1 | 2 | 3 |
| probe | 6 | 0 | 0 |
| **Total** | **12** | **4** | **3** |

Three returns and one expanded expression have enclosing ranges. For example, the two additions inside `let_double!` have different internal points (10 and 11) and different expansion ranges. Both map to the same 30-byte invocation at offset 934. The compiler distinguishes the claims even where the source offers only one jump target. The 12 range matches do not establish 12 editor round trips. The live reverse-jump test covers the selected vec statement above.

## Build cost and scope

At [Rattle 3237c1496](https://github.com/anthropics/rattle/tree/3237c1496bb7566637d2bacf51c67d8c984d4e56), the experiment starts with 209 compiler objects, a modified AnTT image and regenerated checker data. It recompiles three Rattle crates and requires the same import table before relinking. The observed Linux amd64 producer was about 161 MiB and the image about 78 MiB. Changes to compiler internals require reviewing and replaying the patches. CI applies the patch stack, checks the two proving crates through MIR, and tests the decoder. It does not produce the private executable or prove the modified compiler. The release excludes that executable, image, profiles and local captures.

| Input | SHA-256 for this v2 run |
| --- | --- |
| Private control | `cd492042a006bdf21046881f43a6dfe14c67a7f1136ec2d56bf04cf2bdf37da9` |
| Private producer | `68fc5c96394a65c79bd9966019311cefef5afeed464c668713733dc98261109d` |

For the generated vec trial, the control theorem took 21.43 s. The modified binary took 25.62 s with reporting disabled and 27.47 s with reporting enabled, emitting 51,602 bytes. This was one run per condition in that order on an Apple M4 with Docker translating Linux amd64, one CPU and a 3 GiB limit per container. The three diagnostic streams and exit codes matched. The 1.85 s difference between the latter runs includes host noise. The editor additionally copies and hashes inputs and runs the control. None of these figures measures the edit-to-diagnostic p95 in [#37](https://github.com/Maokami/sidefang/issues/37).

In a separate live Neovim run, pressing `O` on the vec answer took 153.33 s for the whole inspection. Its two theorem calls took 31.31 s and 34.97 s. A second live run took 111.65 s with 18.88 s and 31.61 s in the two calls. Both returned to the same statement and reported the same point and context. The rest includes preparing dependencies, launching processes, checking the inputs and moving data. The panel displays these timings. The high cost is why the inspection runs only on explicit request with both private builds configured. With neither build present, `O` explains the missing producer and `D` returns to the ordinary workbench.
