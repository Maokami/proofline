# Browser walkthrough

[Open the example](https://maokami.github.io/sidefang/) or run it locally from the repository root.

```sh
npm ci --ignore-scripts --include=dev
npm run build:site
python3 -m http.server 8080 --bind 127.0.0.1 --directory dist/pages
```

Visit [localhost](http://127.0.0.1:8080/). Choose `at`, `sum()` twice and `+=`. The matching fields in [Nodes.antt](https://github.com/anthropics/rattle/blob/3237c1496bb7566637d2bacf51c67d8c984d4e56/rattle/tests/programs/vec/app/proofs/Nodes.antt#L64-L70) begin on lines 64, 65, 66 and 70. The arrow keys step through the four goals. The URL fragment preserves the selection. Without JavaScript or Wasm, the addition and a link to [all four goals](vec.json) remain available.

## What is live

The input is a **recorded compiler trial** for the Rattle [vec/app source](https://github.com/anthropics/rattle/blob/3237c1496bb7566637d2bacf51c67d8c984d4e56/rattle/tests/programs/vec/app/src/main.rt#L47) at revision `3237c1496`. It contains the four claims, givens, assumptions and selected operations from the editor, plus their answer fields. The proof terms have whitespace normalized. The file excludes local paths, workspace identifiers and revision counters.

The browser instantiates the [same Wasm module](../engine/sidefang.wasm) as the language server. Its [Rattle code](../engine/src/main.rt) chooses the unique answer field by name and compares consecutive lists of complete assumptions. In particular, the `sum` assumption becomes available at the last goal. The short English explanations are hand-written. They are not compiler output. The page does not recheck a proof, send source to a server or connect to an editor.

## Check the recording

With [the toolchain](../docs/guide.md#compiler-goals) and [matching driver](../docs/design.md#compiler-session) configured, set `RATTLE_ROOT` to a clean checkout of the pinned upstream revision. From the Sidefang root, run the following.

```sh
npm test
nvim --headless -i NONE -u nvim.lua -c 'luafile test/answers.lua'
```

The [editor test](../test/answers.lua) compares the source line and anchors, generated claims, assumptions, givens and proof locations with a fresh Neovim invocation. It also checks the text of each answer against the upstream file. When updating the pin, review any differences before updating the recorded example.

Only the static contents of `dist/pages/` are deployed. The Pages workflow builds on `main` and grants deployment permission to a separate job. See [NOTICE](../NOTICE) and the bundled [license texts](../engine/licenses).
