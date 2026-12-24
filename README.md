# ![Sidefang — Code and proof, side by side. Rattle, AnTT and Neovim.](docs/brand/banner.png)

**Sidefang** is a Neovim workbench and language server for [Rattle and AnTT](https://github.com/anthropics/rattle). Open a Rattle function beside its AnTT proof. As you move between them, the Infoview shows the current goal and the assumptions you can use.

[**Try in your browser**](https://maokami.github.io/sidefang/) · [Try locally](#try-it-locally) · [Install](docs/guide.md#install) · [User guide](docs/guide.md) · [한국어](docs/neovim.ko.md) · [Upgrading from Proofline](docs/migration.md)

## One line, four proof obligations

```rust
total += self.children.at(index).sum();
```

[Select `+=`, `at` or `sum()` in the interactive example](https://maokami.github.io/sidefang/#overflow_add-total). It runs Sidefang’s Rattle resolver on a recorded compiler trial, with no installation.

In [`Node::sum`](https://github.com/anthropics/rattle/blob/3237c1496bb7566637d2bacf51c67d8c984d4e56/rattle/tests/programs/vec/app/src/main.rt#L47), `total` is a `u8`. What keeps the addition from overflowing?

With the [compiler tools](docs/guide.md#compiler-goals) and [driver](docs/design.md#compiler-session) installed, place the cursor on `+=` and press `\w`. Sidefang opens the [AnTT proof at line 70](https://github.com/anthropics/rattle/blob/3237c1496bb7566637d2bacf51c67d8c984d4e56/rattle/tests/programs/vec/app/proofs/Nodes.antt#L70) and shows the goal alongside it. Move to `sum()` to see the two obligations for the recursive call.

![Actual Neovim session with the addition in main.rt, its proof in Nodes.antt and the overflow goal in the Infoview](docs/workbench.png)

Change a precondition and use [`\R` to find proofs to revisit](docs/guide.md#revisit-proofs-after-an-edit). In the panel, [`E` compares written names with the printed AnTT term](docs/guide.md#trace-one-answer).

The Infoview shows a **compiler trial**. Run `:RattleVerify` for a fresh crate theorem under dependency contracts. [What the results mean](docs/design.md#compiler-evidence)

## Try it locally

Explore Sidefang’s own [Rattle resolver](engine/src/main.rt#L6) and [AnTT specification](engine/specs/Lib.antt#L16). You need **Node.js 20+** and **Neovim 0.11+**. The demo runs in a separate Neovim session with the bundled WebAssembly resolver. It needs no Docker or Rattle installation.

```sh
git clone https://github.com/Maokami/sidefang.git
cd sidefang
npm ci --ignore-scripts --include=dev
npm run demo
```

1. The cursor starts on `merge` in a Rattle contract. Press `gd` to open its AnTT definition.
2. Press `Ctrl-O` to return. Use `\?` for shortcuts or `\` then Space for actions.
3. Quit with `:qa`. To use Sidefang in your own setup, follow the [installation guide](docs/guide.md#install).

## Choose what to install

| I want to… | Set up |
| --- | --- |
| Follow contracts, specifications and proof references | [Source navigation](docs/guide.md#install) with Node and the included Wasm resolver |
| See generated goals, search helpers and try a term in a proof hole | [Goal toolchain](docs/guide.md#compiler-goals) for trusted projects |
| Match individual operations where possible and inspect typed calls | [Compiler driver](docs/design.md#compiler-session) alongside the goal toolchain |
| Check standalone AnTT projects | [Upstream AnTT language server](docs/guide.md#optional-antt-checker) |

**Development preview.** Source links are inferred. A compiler can report only a line for some operations. Fresh checks after proof edits can take seconds. [Limits](docs/guide.md#limits) · [Roadmap](docs/roadmap.md)

## Inside Sidefang

The resolver and [goal reader](goal-reader/src/main.rt) are written in Rattle, with specifications and proofs in AnTT. A TypeScript server handles LSP requests and a Lua plugin manages the Neovim views. [Design and proof coverage](docs/design.md) · [Decisions](docs/adr/README.md)

[Contribute](CONTRIBUTING.md) · [Releases](https://github.com/Maokami/sidefang/releases) · [CI](https://github.com/Maokami/sidefang/actions/workflows/ci.yml) · [Engine checks](https://github.com/Maokami/sidefang/actions/workflows/engine.yml) · [Apache 2.0](LICENSE) · [Notices](NOTICE)
