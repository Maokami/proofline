-- A standalone session. Nothing is written to the user's Neovim config.
local root = vim.fn.fnamemodify(debug.getinfo(1, 'S').source:sub(2), ':p:h:h')
vim.opt.runtimepath = { vim.env.VIMRUNTIME }
vim.opt.loadplugins = false
vim.opt.number = true
vim.opt.cursorline = true
vim.opt.swapfile = false
vim.opt.shadafile = 'NONE'
vim.env.ANTT_BIN = '/disabled-in-sidefang-demo'
for _, key in ipairs({ 'DRIVER', 'TOOLCHAIN', 'WORKSPACE' }) do
  vim.env['PROOFLINE_' .. key] = nil
  vim.env['SIDEFANG_' .. key] = nil
end

dofile(root .. '/nvim.lua')
vim.api.nvim_create_autocmd('BufReadPost', {
  pattern = { '*.rt', '*.antt' },
  callback = function(event) vim.bo[event.buf].readonly = true end,
})
vim.api.nvim_create_autocmd('BufReadPost', {
  pattern = '*/engine/src/main.rt',
  once = true,
  callback = function()
    local line, col = unpack(vim.fn.searchpos([[specs\.\zsmerge]], 'w'))
    if line > 0 then vim.api.nvim_win_set_cursor(0, { line, col - 1 }) end
  end,
})
vim.api.nvim_create_autocmd('LspAttach', {
  callback = function(event)
    vim.keymap.set('n', 'gd', vim.lsp.buf.definition, { buffer = event.buf, desc = 'Follow definition' })
    vim.notify(vim.bo[event.buf].filetype == 'rattle'
      and 'Sidefang   gd → AnTT definition    \\? → keys    :qa → quit'
      or 'Sidefang   Ctrl-O → Rattle contract    :qa → quit')
  end,
})
