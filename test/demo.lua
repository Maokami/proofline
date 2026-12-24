local function run()
  local function at(path, line)
    return vim.fn.expand('%:p'):sub(-#path) == path and vim.fn.line('.') == line
  end
  assert(vim.wait(6000, function() return vim.fn.maparg('gd', 'n', false, true).callback == vim.lsp.buf.definition end), 'missing demo keymap')
  assert(at('engine/src/main.rt', 6) and vim.fn.expand('<cword>') == 'merge')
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
  assert(vim.wait(6000, function() return at('engine/specs/Lib.antt', 12) end), vim.fn.expand('%:p'))
  vim.cmd([[execute "normal! \<C-O>"]])
  assert(at('engine/src/main.rt', 6))
  print('Sidefang demo, contract round trip and legacy aliases passed')
end
local ok, err = xpcall(run, debug.traceback)
if not ok then print(err) vim.cmd('cquit!') end
vim.cmd('qa!')
