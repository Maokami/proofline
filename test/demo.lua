local function run()
  local function at_merge(path, pattern)
    return vim.fn.expand('%:p'):sub(-#path) == path
      and vim.fn.expand('<cword>') == 'merge' and vim.api.nvim_get_current_line():match(pattern) ~= nil
  end
  assert(vim.wait(6000, function() return vim.fn.maparg('gd', 'n', false, true).callback == vim.lsp.buf.definition end), 'missing demo keymap')
  assert(at_merge('engine/src/main.rt', 'ensures .*specs%.merge '))
  local contract = vim.fn.getpos('.')
  assert(vim.bo.readonly)
  assert(require('sidefang.info') == require('proofline.info'))
  assert(require('sidefang.progress') == require('proofline.progress'))
  local enabled = require('sidefang.enabled')
  for _, key in ipairs({ 'mappings', 'progress' }) do
    vim.g['proofline_' .. key] = false
    assert(not enabled(key))
    vim.g['sidefang_' .. key] = true
    assert(enabled(key))
    vim.g['sidefang_' .. key] = false
    vim.g['proofline_' .. key] = true
    assert(not enabled(key))
  end
  vim.api.nvim_feedkeys('gd', 'mx', false)
  assert(vim.wait(6000, function()
    return at_merge('engine/specs/Lib.antt', '^abbrev pub merge :')
  end), vim.fn.expand('%:p') .. ' ' .. vim.api.nvim_get_current_line())
  vim.cmd([[execute "normal! \<C-O>"]])
  assert(at_merge('engine/src/main.rt', 'ensures .*specs%.merge '))
  assert(vim.deep_equal(vim.fn.getpos('.'), contract))
  print('Sidefang demo, contract round trip and legacy aliases passed')
end
local ok, err = xpcall(run, debug.traceback)
if not ok then print(err) vim.cmd('cquit!') end
vim.cmd('qa!')
