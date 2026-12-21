#!/usr/bin/env bash
set -euo pipefail
curl -fsSL --retry 3 https://github.com/neovim/neovim/releases/download/v0.11.6/nvim-linux-x86_64.tar.gz -o nvim.tar.gz
echo '2fc90b962327f73a78afbfb8203fd19db8db9cdf4ee5e2bef84704339add89cc  nvim.tar.gz' | sha256sum -c -
tar -xzf nvim.tar.gz
echo "$PWD/nvim-linux-x86_64/bin" >> "$GITHUB_PATH"
