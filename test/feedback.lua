local api = vim.api
local function check()
  local path = assert(vim.env.RATTLE_ROOT) .. '/rattle/tests/programs/vec/app/src/main.rt'
  vim.cmd.edit(vim.fn.fnameescape(path))
  local buf = api.nvim_get_current_buf()
  assert(vim.wait(8000, function() return vim.fn.exists(':RattleKeys') == 2 end))
  local function key(k)
    return (vim.g.maplocalleader or '\\') .. k
  end
  for k, name in pairs({ i = 'Info', p = 'Pin', g = 'Goals', G = 'Goals!', v = 'Verify', ['?'] = 'Keys' }) do
    local rhs = vim.fn.maparg(key(k), 'n')
    assert(rhs:find('Rattle' .. name, 1, true), k .. ' mapped to ' .. rhs)
  end
  local seen
  vim.lsp.util.open_floating_preview = function(lines) seen = table.concat(lines, '\n') end
  vim.cmd.RattleKeys()
  assert(seen:find(':RattleVerify', 1, true))
  local function marks(name)
    return api.nvim_buf_get_extmarks(buf, api.nvim_create_namespace('proofline.' .. name), 0, -1, {details=true})
  end
  local progress = require('proofline.progress')
  local stale = progress.start(buf, 47, false)
  local finish = progress.start(buf, 48, true)
  stale(nil, { lines = {47} })
  assert(#marks('trial') == 0)
  finish(nil, { lines = {48} })
  assert(marks('trial')[1][4].sign_hl_group == 'ProoflineRemaining')
  progress.clear(buf)
  seen = nil
  api.nvim_feedkeys(key('v'), 'x', false)
  assert(marks('theorem')[1][4].sign_hl_group == 'ProoflinePending')
  assert(vim.wait(310000, function() return seen ~= nil end))
  assert(seen:find('Crate theorem', 1, true), seen)
  local verified = marks('theorem')
  assert(#verified == api.nvim_buf_line_count(buf) and verified[1][4].sign_hl_group == 'ProoflineTheorem')
  api.nvim_buf_set_lines(buf, 0, 0, false, { '// edited' })
  vim.cmd.doautocmd('TextChanged')
  assert(#marks('theorem') == 0)
  api.nvim_win_set_cursor(0, { 48, 18 })
  vim.cmd('RattleGoals!')
  local info = require('proofline.info')
  assert(vim.wait(120000, function()
    local panel = info.panel()
    return panel and panel.result and panel.result.proofState == 'empty'
  end), vim.inspect(info.panel() and info.panel().result.status))
  assert(#marks('theorem') == 0, 'empty remaining trial granted a theorem')
  print('Proofline keymaps, theorem, edit and empty trial sign checks passed')
end
local ok, err = xpcall(check, debug.traceback)
if not ok then print(err); vim.cmd('cquit!') end
vim.cmd('qa!')
