local api = vim.api
local function check()
  local root = assert(vim.env.RATTLE_ROOT) .. '/rattle/tests/programs/vec/app'
  local path = root .. '/proofs/Nodes.antt'
  local disk = vim.fn.readfile(path)
  assert(disk[70]:find('overflow_add-total =', 1, true))
  local function edit(file)
    vim.cmd.edit(vim.fn.fnameescape(file))
    assert(vim.wait(7000, function() return vim.fn.exists(':RattleWorkbench') == 2 end), 'attach: ' .. file)
  end
  vim.o.hidden = true
  edit(path)
  local proof = api.nvim_get_current_buf()
  api.nvim_buf_set_lines(proof, 69, 70, false, {})
  local before = api.nvim_buf_get_lines(proof, 0, -1, false)
  edit(root .. '/src/main.rt')
  local origin = api.nvim_get_current_win()
  local line = api.nvim_buf_get_lines(0, 46, 47, false)[1]
  api.nvim_win_set_cursor(origin, { 47, assert(line:find('+=', 1, true)) - 1 })
  local info = require('proofline.info')
  local function contents()
    local panel = info.panel()
    return panel and table.concat(api.nvim_buf_get_lines(panel.buf, 0, -1, false), '\n') or 'no panel'
  end
  local confirm, notice
  vim.notify = function(message) notice = message end
  vim.ui.select = function(choices, opts, callback)
    assert(opts.prompt:find('Nodes.antt', 1, true), opts.prompt)
    assert(choices[2]:find('overflow_add-total = ?goal;', 1, true), vim.inspect(choices))
    confirm = function() callback(choices[2]) end
  end
  vim.cmd.RattleWorkbench()
  assert(vim.wait(120000, function() return confirm ~= nil or notice and notice:find('goals only') end)
    and confirm, tostring(notice) .. '\n' .. contents())
  assert(vim.wait(15000, function() return contents():find('No unique proof field for overflow_add-total', 1, true) end), contents())
  assert(api.nvim_get_current_win() == origin and #api.nvim_tabpage_list_wins(0) == 3)
  assert(vim.deep_equal(before, api.nvim_buf_get_lines(proof, 0, -1, false)))
  confirm()
  assert(vim.wait(30000, function() return api.nvim_buf_line_count(proof) > #before end), tostring(notice))
  local win = vim.fn.bufwinid(proof)
  local row = api.nvim_win_get_cursor(win)[1]
  assert(api.nvim_buf_get_lines(proof, row - 1, row, false)[1] == '  overflow_add-total = ?goal;')
  assert(api.nvim_get_current_win() == origin and vim.bo[proof].modified)
  api.nvim_set_current_win(win)
  vim.cmd('RattleGoals!')
  assert(vim.wait(120000, function()
    for _, d in ipairs(vim.diagnostic.get(proof)) do
      if d.code == 'hole' and d.lnum == row - 1 then return true end
    end
  end), contents() .. '\n' .. vim.inspect(vim.diagnostic.get(proof)))
  vim.cmd.RattleWorkbench()
  assert(api.nvim_get_current_win() == origin and vim.bo[proof].modified)
  assert(vim.deep_equal(disk, vim.fn.readfile(path)))
  print('Proofline missing answer preview, unsaved draft and compiler hole passed')
end
local ok, err = xpcall(check, debug.traceback)
if not ok then print(err); vim.cmd('cquit!') end
vim.cmd('qa!')
