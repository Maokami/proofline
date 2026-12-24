# Sidefang user guide

[Overview](../README.md) · [Install](#install) · [Proof tools](#compiler-goals) · [Shortcuts](#keyboard-shortcuts) · [Limits](#limits) · [Upgrading](migration.md) · [한국어](neovim.ko.md)

## Work on a proof

With the [goal toolchain](#compiler-goals) and [matching driver](design.md#compiler-session) configured, open `vec/app/src/main.rt` at line 47. Put the cursor on `+=` and press `\w`. Sidefang opens the corresponding AnTT answer below the implementation and the Infoview on the right. Try moving to `index += 1`. The answer follows in the paired window. Move back and select `sum()` to inspect its two obligations.

| Question | In Neovim |
| --- | --- |
| Why is the addition safe? | Read goal **4 / 4**, the referenced fields and the helper candidate. Press `D`, then Space on `with_this_child` to reveal the next level. |
| What changed after the call? | Compare `sum-requires` with `overflow_add-total` using `d` and `]g`. The extra `sum` record supplies the result and postcondition. |
| What can I use here? | In an answer, load generated goals with `\g` and complete `known.` or `known.sum.ensures.`. Hover a field for its type. |
| Which lemmas might help? | In the panel, press `S` and enter `conclusion: _ ≡ sum _`. Select a candidate to read it. |
| What is still missing? | Use `\G` in the answer, then `\n` or `\N` to visit each reported hole. Press `\L` to edit and preview a local name or helper application. |
| Will this term check? | Run `\G` on an AnTT hole. Use `\T` to try a term on a temporary copy. Only `:RattleTry!` applies a successful replacement to the unsaved buffer. |

Press `\w` again to close the splits Sidefang created. A pre-existing window or pinned panel stays open. If the call has several matching answers, the workbench asks which to open. A missing or ambiguous link never creates a proof file.

### Start a missing answer

Remove the `overflow_add-total` field on line 70 of `proofs/Nodes.antt` in an unsaved buffer. Press `\w` at the addition in `src/main.rt`. When the typed operation points to one supported answer record, Sidefang offers **Keep unchanged** first and previews `overflow_add-total = ?goal;` as the second choice. Choose the draft, move to its hole and press `\G` to see what the checker expects. Undo restores the buffer. No file is saved.

Only a unique, attached, directly imported `-needs` record in a supported public proof module qualifies. A missing record, ambiguous step or unfamiliar syntax keeps the goal available for reading.

### Work on a proof with two holes

In [Nodes.antt](https://github.com/anthropics/rattle/blob/3237c1496bb7566637d2bacf51c67d8c984d4e56/rattle/tests/programs/vec/app/proofs/Nodes.antt#L70-L71), keep both `λ known.` binders and replace just their bodies with `?target` and `?other` in memory. Keep the terminating semicolons. Press `\G` on `?target`. The panel shows **Hole 1 / 2** and the expected bound `known.loop-index.total + known.sum.result < 256`. Use `\n` to visit the index bound and `\N` to return. The panel keys are `]h` and `[h`. Navigation uses the holes reported by this trial. Refresh after editing.

Press `\L` at the first hole. The menu lists visible bindings and earlier helpers from the same file, such as `with_this_child _`. Edit a suggestion before previewing it. Try `:RattleTry known.requires` to see a diagnostic at the candidate. Previewing the original term instead reports only the other hole. Neither outcome permits automatic replacement. The checker can skip part of an unfinished proof, so [silence is insufficient evidence](adr/0004-candidate-evidence.md).

## Keyboard shortcuts

In a Rattle buffer, press `\` then Space to choose an action, or `\?` to see active shortcuts. Press `\o` to enter the panel and Tab to return. See the [keymap cheat sheet](../doc/sidefang.txt) or run `:help sidefang`. For a manual checkout, run `:helptags doc` once from the repository root.

The prefix follows `<LocalLeader>` (default `\`). Existing mappings take precedence. Use `vim.g.sidefang_mappings = false` or `vim.g.sidefang_progress = false` before loading Sidefang to opt out.

| Keys | Action |
| --- | --- |
| `\?` · `\<Space>` · `\o` | Show keys, choose an action, focus Infoview |
| `\i` · `\p` · `\k` | Toggle Infoview, pin or resume, preview |
| `\w` · `\T` | Pair implementation and proof, preview a term at a reported proof hole |
| `\n` · `\N` · `\L` | Visit the next or previous reported hole, preview a local name or helper |
| `\g` · `\G` · `\v` | Generated goals, remaining goals, fresh crate theorem check |
| `\[` · `\]` | Jump to the previous or next goal line in the current function |
| `\r` · `\f` · `\l` | Related code, proof, loop invariant |
| `\a` · `\A` | Direct or transitive impact |
| `\R` | Pick a proof to revisit from a precondition or loop invariant |
| `\c` · `\t` · `\m` · `\s` | Compiler check, calls, macro expansion, status |

The panel numbers goals in the compiler's order on one line, even when the focused answer comes first. The preview separates explicit fields from possible helpers. Press Enter to visit a link, Space to expand a branch, and `v` to request a fresh theorem for the open crate entry point. A pinned panel marks edits as stale. Refresh before following old links.

Inside the panel, use `[g` and `]g` to select goals. Press `d` to compare the expanded goal with the next one, then cycle through other goals or press `d` again to clear. Enter expands a term, opens a group or follows a link. Press `?` for help. The source gutter uses your theme's diagnostic colors. A warning bar marks a pending function or crate. Info marks generated obligations and Error marks remaining ones. An Ok bar records a successful crate theorem for the current attached snapshot, requested with `:RattleVerify` or the panel's `v`. It makes no claim about individual lines. Higher priority signs can obscure the bars.

## Follow a proof

Open [vec/app/src/main.rt](https://github.com/anthropics/rattle/blob/3237c1496bb7566637d2bacf51c67d8c984d4e56/rattle/tests/programs/vec/app/src/main.rt#L40-L49) in a local upstream checkout. Put the cursor inside `Node::sum`.

| Action | Result |
| --- | --- |
| `:RattleInfo` / `:RattlePeek` | Follow the cursor in a side panel or inspect once in a floating preview. Press Enter on a link, `p` to pin, or `q` to close the panel. |
| `:RattleGoals` / `:RattleGoals!` | Inspect [compiler goals](#compiler-goals) and assumptions on the current line, before or after loading proof answers. |
| `:RattleNextHole` / `:RattlePrevHole` | Visit holes from the current remaining-goals report. |
| `:RattleSuggest` | Preview a source candidate at a reported hole. The menu shows its origin. |
| `:RattlePin` | Freeze the current view or resume live updates. Standalone AnTT buffers show native checker diagnostics. |
| `:RattleRelated` | Browse the function, contracts, referenced specs, loops and associated proofs. |
| `:RattleProof` | Choose a proof field such as `overflow_add-total` in [Nodes.antt](https://github.com/anthropics/rattle/blob/3237c1496bb7566637d2bacf51c67d8c984d4e56/rattle/tests/programs/vec/app/proofs/Nodes.antt#L70). |
| Go to definition on that field | Return to the addition on line 47. The next field leads to the increment on line 48. |
| `:RattleInvariant` | Pick the invariant or measure in `proofs/Invariants.antt`. |
| Go to definition on `specs.sum`, then `:RattleImpact` on `sum` | Inspect direct references and proof candidates associated with those uses. |

On `total` in the same spec, run `:RattleImpact!` to follow the shortest inferred paths through other declarations. For example, select `total → sum → impl Node::sum → overflow_add-total` to open the proof field on line 70. A cycle does not repeat a declaration.

These links are inferred from source names. The commands use Neovim's built-in selection UI and are available in source-index mode. See [the design](design.md) for proof scope and build instructions.

<details>
<summary>Watch a contract jump and a standalone AnTT goal in Neovim</summary>

![Contract jump and hole diagnostic in Neovim](neovim.gif)

Captured with small fixtures and added captions. Standalone proof goals require the [upstream AnTT server](https://github.com/anthropics/rattle/tree/3237c1496bb7566637d2bacf51c67d8c984d4e56/antt/crates/antt-lsp).
</details>

This is an independent project, unaffiliated with Anthropic.

## What runs in each buffer

| Buffer | Active providers |
| --- | --- |
| `.rt` | `rattle_lsp` indexes Rattle declarations, simple parameters and let bindings, and recognizes embedded AnTT in contracts and ghost blocks. |
| `.antt` in a Rattle crate or without a checker | `rattle_lsp` indexes AnTT signatures, modules, data, records, rulesets and constructors. |
| `.antt` with `antt-project.json` and a checker | Upstream `antt lsp` provides semantic highlighting, types, definitions, goals, diagnostics and formatting. `antt_symbols` supplies completion, symbol lists and lexical references in open buffers. |

The Node server supports incremental LSP sync, completion, document/workspace symbols and reference search. Outside companion mode it also provides declaration hover, definition lookup and structural diagnostics for delimiters, strings and comments. It never invokes Bazel or runs code from a project.

## Install

Use **Node.js 20+** and **Neovim 0.11+**. The source index works without a compiler. Choose one installation method.

The [v0.8.0 beta](https://github.com/Maokami/sidefang/releases/tag/v0.8.0-beta.2) includes snapshot-scoped goal links and checked context comparison. Fresh proof diagnostics after an edit can still take several seconds. See [measurements and limits](research/incremental-checking.md).

### lazy.nvim

Add this plugin spec to your [lazy.nvim](https://github.com/folke/lazy.nvim) configuration and run `:Lazy sync`.

```lua
{
  "Maokami/sidefang",
  tag = "v0.8.0-beta.2",
  ft = { "rattle", "antt" },
  build = "npm ci --ignore-scripts --include=dev && npm run build",
}
```

Filetype detection loads before the plugin, so opening a `.rt` or `.antt` file starts the server. No separate setup call is needed.

### Manual installation

```sh
git clone --branch v0.8.0-beta.2 https://github.com/Maokami/sidefang.git ~/projects/sidefang
cd ~/projects/sidefang
npm ci --ignore-scripts --include=dev && npm run build
```

Create `~/.config/nvim/plugin/rattle-lsp.lua` with the following line. Adjust the path if you cloned elsewhere.

```lua
dofile(vim.fn.expand("~/projects/sidefang/nvim.lua"))
```

Restart Neovim and open a `.rt` or `.antt` file. Run `:checkhealth vim.lsp` to see the attached clients.

### Optional Rattle compiler

Run `:RattleStatus` to see which mode is configured. The default runs locally on Node and Wasm. Set `SIDEFANG_DRIVER` to an absolute executable path before starting Neovim to enable experimental compiler requests. See [prebuilt driver and build instructions](design.md#compiler-session).

- `:RattleCheck` checks the current in-memory crate and publishes compiler diagnostics for open files. Editing clears those results.
- `:RattleCalls` on a function name shows the compiler's direct call targets and trait methods.
- `:RattleExpandMacro` on a function name shows its expanded body. For item macros, place the cursor on the invocation.

This adapter needs one root, `src/lib.rt` or `src/main.rt`. The driver can load matching standard interfaces and literal workspace dependencies. After a successful check, hover and definition on supported calls use typed targets until the source changes. On a linked call, Find References lists the calls that match its compiler path in the checked crate, including imported aliases. It can also include the declaration. This list omits uses as values, unresolved indirect calls and callers outside the crate. Queries from declarations and other positions still use the portable index.

If `Vec::new()` has a compiler path but no source file in the project, hover shows the path. Definition and references at that call stay empty even if there is a local `fn new`. If one macro span calls two different targets with the same name, Sidefang withholds the ambiguous result. Repeated calls to the same target in one expansion can still identify that target.

With a trusted workspace, the literal `load("@rattle//bazel:rules.bzl", "rattle_binary")` and corresponding library rule refer to the installed Rattle toolchain. Only its seven standard libraries may use the `@rattle//library/` prefix. The adapter does not evaluate Bazel repository mappings. Use this setup only if those labels refer to the pinned libraries. Other external targets remain unsupported. [Try the resolver's own contract](self-hosting.md) in a separate Neovim process.

### Compiler goals

For trusted projects, install the pinned Linux x86-64 toolchain and both Rattle readers for [diagnostics](../goal-reader/src/main.rt) and [proof terms](../field-reader/src/main.rt). This uses Docker, curl, zstd and several GB of disk. The installer verifies the [preserved Linux distribution](https://github.com/Maokami/sidefang/releases/tag/toolchain-3237c1496-r1), the original file manifest and the compiler using the same pins as CI. [ADR 0003](adr/0003-build-inputs.md) explains the packaging and trust boundary.

```sh
docker pull --platform linux/amd64 debian:bookworm-slim
bash tools/install-goals.sh
export SIDEFANG_TOOLCHAIN="${XDG_DATA_HOME:-$HOME/.local/share}/rattle-lsp/toolchains/3237c1496"
export SIDEFANG_WORKSPACE="$HOME/projects/rattle/rattle"
nvim "$SIDEFANG_WORKSPACE/tests/programs/vec/app/src/main.rt" +47
```

When upgrading, rebuild the TypeScript host, install the matching driver and rerun `bash tools/install-goals.sh` to update both readers. A detached snapshot outside the trusted workspace ignores BUILD settings and receives no green gutter mark. See [supported inputs](trial-dependencies.md#supported-build-inputs).

Run `:RattleGoals` on the addition. The panel shows four obligations on that line, including `(loop-index.total + sum.result) < (2 ^ 8)`. Press `\]` to jump to line 48 for the index bound and again for the return on line 50. At the return the local fact about `sum` has left scope. The optional driver supplies typed step ranges. Matching a unique step in the same file, function and line distinguishes repeated calls and highlights the selected operation. Without a match, line-level goals and inferred links remain available. Goals with no line are listed separately from located goals and receive no gutter mark.

The paired pane tracks the selected obligation within the same trial. Choose `sum-smaller` on the recursive call and return from its answer to the same goal. Two macro expansions may point to the same invocation. In that case Sidefang keeps the goals on their source line and omits the exact operator jump. See the [19-case comparison](research/operation-links.md).

The snapshot number identifies the inputs for this server session. After an explicit successful verification, the panel can show **Crate theorem current** alongside the generated goals. Editing clears the mark. The [checked Rattle rules](design.md#snapshot-and-verification-state) distinguish that result from an empty trial, preview or detached check.

To compare the recursive call with the addition, expand `sum-requires` and press `d`. Select `overflow_add-total` with `]g`. The two goals share 12 assumptions. Only the addition has the `sum` record with its result, postcondition and range. Enter expands shared entries and long terms. Comparison matches exact text within each group, including duplicates. It shows what is available, without tracing proof dependencies. A new goal response clears the comparison. Pinning with `p` freezes the whole view.

| Panel key | Action |
| --- | --- |
| `t` | Pick a goal in the current function. Rows follow source lines, with compiler order on ties. Plus and minus mark fact names entering or leaving the list since the preceding row. |
| `D` | Expand or hide source dependencies. Follow a helper, loop invariant or contract with Enter. |
| `E` | Run a fresh trial for the selected answer. Compare written references with explicit definitions in the printed term. Use Space to expand, Enter to visit and `D` to close. |
| `O` | Inspect an ordinary goal in an optional [instrumented compiler trial](#inspect-a-compiler-origin). |
| `r` | Jump to an explicit `known.*` occurrence or possible helper in the selected goal's proof source. |
| `K` | Inspect the local fact or given under the cursor, including the full record for a projection such as `at.result`. Falls back to declaration lookup. |
| `gd` | List AnTT declarations matching the last component of a name such as `specs.sum`. |
| `s` / `S` | Rank local AnTT declarations by the goal, or filter signatures by text, `type: Node → ℕ` or `conclusion: ?x ≡ ?x`. Choose a candidate to visit its source. |

Try `r` on `overflow_add-total` to visit `known.sum.ensures.value` in Nodes.antt. The reference list requires a unique record field or named answer and shows source occurrences only. It cannot identify every dependency introduced by elaboration or tactics. The timeline describes reported obligations in source order. Search returns up to 30 source candidates. In type patterns `_` matches a subterm, and repeated `?x` matches the same written structure. This bounded parser does no elaboration or proof search. The source tree flags cycles and ambiguous declarations.

### Inspect a compiler origin

The standard installation supports `D` and `E` without a custom compiler. For `O`, first [build the experimental producer](research/compiler-origins.md) in separate directories. Open `proofs/Nodes.antt` at line 70, run `:RattleWorkbench` and press `O` inside the panel. Sidefang compares a fresh development trial with its control. Select the statement row and press Enter to return to the full addition on line 47. Press `D` to leave the inspection.

The point number identifies a statement within that compiler run. The panel shows the answer route and each recorded binder in compiler order. A macro may point to its invocation and a return to its enclosing block. Missing or mismatched evidence gives no jump. Use `v` for a separate check of the crate.

### Trace one answer

Build [AnTT at the supported revision](https://github.com/anthropics/rattle/blob/3237c1496bb7566637d2bacf51c67d8c984d4e56/antt/README.md#getting-started). Put `antt` on PATH or export `ANTT_BIN` with its absolute path before starting Neovim. The toolchain above includes the Rattle field reader. The source tree on `D` works without the printer.

Open the workbench on line 47 of the example. Press `E` in the panel and expand `with_this_child`. In `overflow_add-total` the helper is written once and appears once in the printed term. Its own body names `sum_from-next`. Now move to `Nodes.antt:76`, wait for `loop-index-preserved` and press `E` again. The one written helper appears twice in that term.

A printed zero means the inspected term contains no explicit reference to that definition. Unavailable means the field, source link or trial supplied insufficient evidence. For example, a projection such as `known.requires` stays a source reference. A failed check discards the counts. The [limits and examples](research/field-dependencies.md) explain why counts cannot establish necessity or tactic order. Press `v` for a separate crate theorem check.

### Revisit proofs after an edit

Place the cursor inside `requires` on line 41 of `vec/app/src/main.rt` and press `\R` (`:RattleRevisit`). Two answers explicitly mention the bound. Pick `overflow_add-total` to jump to the proof on line 70. The picker reads unsaved changes and rechecks the chosen path before jumping.

Try the same command in `proofs/Invariants.antt:28`. Four answers are reachable. Pick the addition and use `\w` to open the workbench. The path shows the shortest sequence of written uses found in the current owner.

```text
loop-index.invariant
  → with_this_child       · source only
  → overflow_add-total    · printed 1
```

The last count appears **after pressing E**. AnTT's printed answer contains one occurrence of the helper. The first link is a projection in source. Enter visits the use at each step. Use `v` to request a fresh crate theorem check with the entry point open. Editing clears both the path and any prior verification mark.

The [reverse search](../revisit.ts) uses the Rattle traversal behind `:RattleImpact!`. It visits at most 512 consumers and 4,096 references and returns at most 2,048 path steps. Ambiguity, unsupported forms and skipped imports can leave gaps. A missing path cannot rule out implicit uses or effects in other functions and crates. For changes to a top-level spec, use `:RattleImpact!`.

### Try a replacement

In an answer under `proofs/`, `:RattleGoals!` can report the expected type of a hole such as `?goal`. Place the cursor on it and run `:RattleTry <term>` to check a single-line expression on a temporary snapshot. The command runs the full crate theorem step, so an unrelated error can block a replacement. `:RattleTry! <term>` checks again and applies the edit only on success while the buffer and cursor still match. It never writes to disk or marks the original crate as verified.

- `:RattleGoals` runs a trial with specs and invariant definitions, omitting ordinary proof answers.
- `:RattleGoals!` includes the project's answers. An empty line result says only that the trial reported no goals there. It cannot certify the function or its callees.
- The first request can take tens of seconds. A read-only Docker container with networking disabled runs `theorem --trial --only … --no-callees` on a temporary copy. The server caches up to eight function and mode combinations and reuses a bounded [dependency bundle](trial-dependencies.md) between trials. A reused label marks a shared or cached trial. Completed generated goals can survive edits to ordinary proof answers. Changes to Invariants, Impls, specs, lemmas, Rattle inputs or dependencies invalidate them. Explicit crate verification always runs afresh. Only saved dependency files and literal local BUILD labels under the trusted workspace are supported. Save external AnTT edits before requesting a new trial.

Run `:RattleVerify` from `src/main.rt` or `src/lib.rt` to request a fresh theorem for compiler-selected obligations under dependency contracts. Save external edits first. This command requires successful completion and a nonempty theorem artifact. The pinned compiler can exclude functions without contracts. Use the upstream build for dependency proofs and a final executable verdict. See [evidence boundaries](design.md#compiler-evidence).

### Optional AnTT checker

For type checking, proof goals and formatting, install the upstream CLI separately. Set `ANTT_BIN` to the absolute path of the upstream executable, put `antt` on PATH, or build the matching CLI with rustup and a C compiler from an [upstream checkout](https://github.com/anthropics/rattle) at `~/projects/rattle`:

```sh
cd ~/projects/rattle/antt
CARGO_TARGET_DIR="${XDG_DATA_HOME:-$HOME/.local/share}/rattle-lsp/target" \
  cargo build --locked -j 2 -p antt
```

The last command uses the upstream dev profile and the fallback executable path in nvim.lua. No Rattle compiler build is needed for source navigation. Use `node dist/server.js` directly for other clients, with a crate root URI and language IDs `rattle` and `antt`.

## Try it

The demo uses `gd` for definition and inline diagnostic text. If your config doesn't already provide these, add this optional block to your Neovim config.

```lua
vim.api.nvim_create_autocmd("FileType", {
  pattern = { "rattle", "antt" },
  callback = function(event)
    vim.keymap.set("n", "gd", vim.lsp.buf.definition, { buffer = event.buf })
    vim.keymap.set("n", "gl", vim.diagnostic.open_float, { buffer = event.buf })
  end,
})
```

Use `gl` to read the goal under the cursor. For the inline view shown above, `:lua vim.diagnostic.config({ virtual_text = true })` enables inline diagnostics across the session.

### Follow a contract

Open `rattle/tests/programs/separate/a/src/lib.rt` in the upstream checkout. Use definition on `larger` in `specs.larger` to reach `specs/Lib.antt`. In `proofs/Lib.antt`, definition on `max-needs` leads back to `fn max`. Simple ghost import aliases such as `word` and `twin.UnOp-eval` in `examples/exprc/src/expr.rt` are supported.

### Inspect a proof goal

In a new directory, create `antt-project.json` containing `{"name":"demo"}` and open `src/Lib.antt` with the upstream checker installed.

```text
data Bit : Type 0 where
  off : Bit
  on : Bit

flip : Bit → Bit
flip off = on
flip on = ?goal
```

The expected type is `⊢ Bit`. Replace `?goal` with `off` and the diagnostic clears. The goal tells you the type required here. Either constructor has that type, so the type alone does not establish that `flip` negates its input.

In AnTT or a contract, complete `\to`, `\mapsto`, `\eq`, `\nat`, `\le`, `\lambda`, `\times` or `\sum` to insert a Unicode symbol. Use `:checkhealth vim.lsp` to inspect clients. The integration reuses local `config.lsp.on_attach` and `config.completion.capabilities` if available. Without them, use Neovim's default LSP bindings and omnifunc.

## Limits

- Rattle needs generated modules for checking proofs. The source index does **no type checking, borrow checking, or proof verification**. A structural diagnostic-free buffer gives no verdict. Use the upstream Bazel build for verification. Upstream AnTT LSP also allows holes during editing.
- References match spellings. Nested shadowing, overloads, imports, multiline signatures, visibility and generated names are approximate. Simple `-needs` and `-given` jumps target a source declaration. A missing or ambiguous result is possible.
- The nearest BUILD.bazel, BUILD or antt-project.json determines the root, otherwise the buffer directory. The index reads open buffers first, then root files and src, specs, proofs and lemmas up to depth 12, skipping symlinks and nested projects. Strict compiler requests reject nested packages and unsupported inputs. Their active-crate limits are 300 files, 512 KiB per file and 4 MiB overall, including unsaved buffers. Workspace symbol search returns at most 200 results.
- Standalone AnTT uses the upstream project's resolver. Imports are read from disk. Save imported edits before relying on dependent diagnostics. Large libraries can take time and memory on first open.

## Tests

Tested against [anthropics/rattle at 3237c14](https://github.com/anthropics/rattle/tree/3237c1496bb7566637d2bacf51c67d8c984d4e56). Run from the repository root with the Neovim integration loaded. Tests create temporary fixtures, and the upstream test only reads existing sources.

```sh
npm test
nvim --headless -i NONE -u nvim.lua -c 'luafile test/nvim.lua'
nvim --headless -i NONE -u nvim.lua -c 'luafile test/focus.lua'
LAZY_PATH="$HOME/.local/share/nvim/lazy/lazy.nvim" nvim --headless -i NONE -u test/lazy.lua -c 'luafile test/nvim.lua'
TEST_ANTT=1 nvim --headless -i NONE -c 'luafile test/nvim.lua'
RATTLE_ROOT="$HOME/projects/rattle" nvim --headless -i NONE -c 'luafile test/upstream.lua'
```

## License

[Apache License 2.0](../LICENSE). The Wasm module includes Rattle library code. See [NOTICE](../NOTICE) and [third-party licenses](../engine/licenses). The compiler and AnTT checker are installed separately.
