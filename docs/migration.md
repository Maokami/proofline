# Upgrading from Proofline

Sidefang is the new name of Proofline. The repository briefly used `rattletrace`. The GitHub redirects preserve commits, releases, issues and pull requests.

## Existing installations

- **lazy.nvim** users should replace the old plugin entry with [the Sidefang spec](guide.md#lazynvim) and run `:Lazy sync`. Keep one copy in the runtime path.
- **Manual installs** can keep the checkout directory and `dofile` path. Start with a clean working tree and use the instructions for your installation.

If you installed a release with `git clone --branch v0.8.0-beta.1`, the checkout has a detached HEAD. To stay on a release, fetch and select the new tag.

```sh
git remote set-url origin https://github.com/Maokami/sidefang.git
git fetch origin --tags
git switch --detach v0.8.0-beta.2
```

If you already track `main`, update the remote and pull the changes.

```sh
git remote set-url origin https://github.com/Maokami/sidefang.git
git pull --ff-only
```

After either update, rebuild and refresh the help tags.

```sh
npm ci --ignore-scripts --include=dev
npm run build
nvim --headless -u NONE -i NONE -c 'helptags doc' -c 'qa!'
```

For SSH use `git@github.com:Maokami/sidefang.git`. Restart Neovim, then open a Rattle buffer and run `:RattleStatus`. Existing `:Rattle*` commands, keys and the `rattle_lsp` client name are unchanged. Try `:help sidefang`.

## Names and compatibility

| Current | Compatibility |
| --- | --- |
| `vim.g.sidefang_mappings` and `vim.g.sidefang_progress` | The corresponding `proofline_` options still work. A Sidefang setting takes priority, including `false`. |
| `SIDEFANG_DRIVER`, `SIDEFANG_LINUX_BINARY`, `SIDEFANG_STDLIB`, `SIDEFANG_WORKSPACE`, `SIDEFANG_TOOLCHAIN` | The server accepts `PROOFLINE_` names as fallbacks. Keep existing toolchain data under `rattle-lsp`. |
| `sidefang-driver` and `engine/sidefang.wasm` | Use the [matching release](design.md#compiler-session) for a new install. Leave earlier release files under their original names. |
| `require('sidefang.info')` and other Lua modules | The plugin registers aliases for the old modules when it loads. Update any early imports and panel filetype checks to `sidefang`. |
| `SidefangPending`, `SidefangGenerated`, `SidefangRemaining` and `SidefangTheorem` | By default each links through the earlier highlight group. |

The internal Rattle crate names, `proofline/*` LSP extension methods, stored observation schemas and `proofline-goals-v2` reader protocol keep their identifiers. The benchmark scripts use the original environment keys documented in their research notes.
