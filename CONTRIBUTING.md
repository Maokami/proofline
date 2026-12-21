# Contributing to Proofline

For a bug, include a small example and mark the cursor position. For a feature, describe the editing task and the result you want. Report potential vulnerabilities [privately](SECURITY.md).

## Run the checks

Use Node.js 20 or newer. From the repository root, run

```sh
npm ci --ignore-scripts --include=dev
npm test
```

This builds the TypeScript host, runs the unit tests and checks parity against the bundled Rattle Wasm module. For editor changes, also run the integration test with Neovim 0.11 or newer.

```sh
nvim --headless -i NONE -u nvim.lua -c 'luafile test/nvim.lua'
```

See [additional tests](README.md#tests) for lazy.nvim, AnTT and upstream Rattle fixtures.

## Submit a change

- Keep the pull request focused. Use a descriptive Conventional Commit such as `fix(nvim): clear stale goals after edits`.
- Add a regression case for changed behavior. For cross-language navigation, include both ends of the jump and check the destination.
- Keep inferred information distinct from checker results. If a feature uses an optional tool, check what the editor shows when that tool is unavailable.
- Edit TypeScript sources directly and leave generated `dist/` files out of the change. For changes to the bundled Wasm, include the corresponding Rattle source and describe how you rebuilt it.
- Explain how to reproduce the result, list the checks you ran and mention any you skipped.
