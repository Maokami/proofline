# Sidefang artwork

[README banner](banner.png) · [Social preview](social.png) · [Transparent mascot](sidefang.png)

The README and sharing image use the same mascot. The path on the sharing image points from the addition in the upstream [vec example](https://github.com/anthropics/rattle/tree/3237c1496bb7566637d2bacf51c67d8c984d4e56/rattle/tests/programs/vec/app) to the AnTT answer. The [editor image](../workbench.png) comes from Neovim's live UI grid.

To render the covers on macOS with Avenir Next, Menlo and librsvg, run these commands in this directory. Keep the relative reference to `sidefang.png` in both SVGs.

```sh
rsvg-convert banner.svg -o banner.png
rsvg-convert social.svg -o social.png
```
