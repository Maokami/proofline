# Rattle + AnTT for Neovim

Jump from a Rattle contract to its AnTT definition, search references across a crate, and see the expected type of a hole as you edit a standalone AnTT proof.

[![CI](https://github.com/Maokami/rattle-lsp/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/Maokami/rattle-lsp/actions/workflows/ci.yml)

**Unofficial · v0.1.0 preview** · [Install](#install) · [Try it](#try-it) · [Limits](#limits) · [Apache-2.0](LICENSE)

![Neovim jumps from specs.same in a Rattle contract to the AnTT definition. In a separate AnTT project, replacing off with ?goal shows ⊢ Bit. Restoring off clears the goal.](docs/neovim.gif)

This independent project is not affiliated with Anthropic. It pairs a source index with the [upstream AnTT language server](https://github.com/anthropics/rattle/tree/3237c1496bb7566637d2bacf51c67d8c984d4e56/antt/crates/antt-lsp). The demo uses small fixtures captured from Neovim, with captions added.

## What runs in each buffer

| Buffer | Active providers |
| --- | --- |
| `.rt` | `rattle_lsp` indexes Rattle declarations, simple parameters and let bindings, and recognizes embedded AnTT in contracts and ghost blocks. |
| `.antt` in a Rattle crate or without a checker | `rattle_lsp` indexes AnTT signatures, modules, data, records, rulesets and constructors. |
| `.antt` with `antt-project.json` and a checker | Upstream `antt lsp` provides semantic highlighting, types, definitions, goals, diagnostics and formatting. `antt_symbols` supplies completion, symbol lists and lexical references in open buffers. |

The Node server supports incremental LSP sync, completion, document/workspace symbols and reference search. Outside companion mode it also provides declaration hover, definition lookup and structural diagnostics for delimiters, strings and comments. It never invokes Bazel or runs code from a project.

## Install

Use **Node.js 20+** and **Neovim 0.11+**. The source index works without a compiler. Choose one installation method.

### lazy.nvim

Add this plugin spec to your [lazy.nvim](https://github.com/folke/lazy.nvim) configuration and run `:Lazy sync`.

```lua
{
  "Maokami/rattle-lsp",
  ft = { "rattle", "antt" },
  build = "npm ci --ignore-scripts",
}
```

Filetype detection loads before the plugin, so opening a `.rt` or `.antt` file starts the server. No separate setup call is needed.

### Manual installation

```sh
git clone https://github.com/Maokami/rattle-lsp.git ~/projects/rattle-lsp
cd ~/projects/rattle-lsp
npm ci --ignore-scripts
```

Create `~/.config/nvim/plugin/rattle-lsp.lua` with the following line. Adjust the path if you cloned elsewhere.

```lua
dofile(vim.fn.expand("~/projects/rattle-lsp/nvim.lua"))
```

Restart Neovim and open a `.rt` or `.antt` file. Run `:checkhealth vim.lsp` to see the attached clients.

### Optional AnTT checker

For type checking, proof goals and formatting, install the upstream CLI separately. Set `ANTT_BIN` to the absolute path of the upstream executable, put `antt` on PATH, or build the matching CLI with rustup and a C compiler from an [upstream checkout](https://github.com/anthropics/rattle) at `~/projects/rattle`:

```sh
cd ~/projects/rattle/antt
CARGO_TARGET_DIR="${XDG_DATA_HOME:-$HOME/.local/share}/rattle-lsp/target" \
  cargo build --locked -j 2 -p antt
```

The last command uses the upstream dev profile and the fallback executable path in nvim.lua. No Rattle compiler build is needed for source navigation. Use `node server.js` directly for other clients, with a crate root URI and language IDs `rattle` and `antt`.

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
- The nearest BUILD.bazel, BUILD or antt-project.json determines the root, otherwise the buffer directory. The index reads open buffers first, then root files and src, specs, proofs and lemmas up to depth 12, skipping symlinks and nested projects. Limits per query are 300 candidate files, 512 KiB per disk file and 4 MiB total. Workspace symbol search returns at most 200 results.
- Standalone AnTT uses the upstream project's resolver. Imports are read from disk. Save imported edits before relying on dependent diagnostics. Large libraries can take time and memory on first open.

## Tests

Tested against [anthropics/rattle at 3237c14](https://github.com/anthropics/rattle/tree/3237c1496bb7566637d2bacf51c67d8c984d4e56). Run from this directory with the Neovim integration loaded. Tests create temporary fixtures, and the upstream test only reads existing sources.

```sh
npm test
nvim --headless -i NONE -u nvim.lua -c 'luafile test/nvim.lua'
LAZY_PATH="$HOME/.local/share/nvim/lazy/lazy.nvim" nvim --headless -i NONE -u test/lazy.lua -c 'luafile test/nvim.lua'
TEST_ANTT=1 nvim --headless -i NONE -c 'luafile test/nvim.lua'
RATTLE_ROOT="$HOME/projects/rattle" nvim --headless -i NONE -c 'luafile test/upstream.lua'
```

## License

[Apache License 2.0](LICENSE). Rattle and the AnTT checker are separate upstream projects and are not bundled here.
