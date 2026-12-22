local function check()
  local path = assert(vim.env.RATTLE_ROOT) .. '/rattle/tests/programs/vec/app/src/main.rt'
  vim.cmd.edit(vim.fn.fnameescape(path))
  assert(vim.wait(5000, function() return vim.fn.exists(':RattleInfo') == 2 end))
  vim.api.nvim_win_set_cursor(0, { 47, 13 })
  vim.cmd.RattleInfo()
  local panel
  local function line(text)
    for _, win in ipairs(vim.api.nvim_tabpage_list_wins(0)) do
      local buf = vim.api.nvim_win_get_buf(win)
      if vim.bo[buf].filetype == 'proofline' then
        panel = win
        for i, value in ipairs(vim.api.nvim_buf_get_lines(buf, 0, -1, false)) do
          if value:find(text, 1, true) then return i end
        end
      end
    end
  end
  assert(vim.wait(5000, function() return line('▶ overflow_add-total') ~= nil end))
  assert(line('requires { specs.sum') and line('Show that the sum fits'))
  local api = vim.api
  local ns = assert(api.nvim_get_namespaces().ProoflineInfo)
  local marks = api.nvim_buf_get_extmarks(api.nvim_win_get_buf(panel), ns, 0, -1, { details = true })
  assert(marks[1][4].hl_group == 'Title')
  local original = api.nvim_get_current_win()
  api.nvim_set_current_win(panel)
  api.nvim_feedkeys(vim.keycode('?'), 'x', false)
  local help = vim.tbl_filter(function(win)
    return api.nvim_win_get_config(win).relative ~= ''
  end, api.nvim_tabpage_list_wins(0))
  assert(#help == 1)
  local text = table.concat(api.nvim_buf_get_lines(api.nvim_win_get_buf(help[1]), 0, -1, false))
  assert(text:find('Next goal') and text:find('Pin or resume'))
  api.nvim_win_close(help[1], true)
  api.nvim_set_current_win(original)
  vim.cmd.RattlePin()
  vim.api.nvim_win_set_cursor(0, { 48, 13 })
  vim.cmd.doautocmd('CursorMoved')
  vim.wait(200)
  assert(line('▶ overflow_add-total'))
  vim.cmd.RattlePin()
  assert(vim.wait(5000, function() return line('▶ overflow_add-index') ~= nil end))
  local source = vim.api.nvim_get_current_win()
  for _, target in ipairs({ { 47, 'total' }, { 48, 'index' } }) do
    vim.api.nvim_set_current_win(source)
    vim.api.nvim_win_set_cursor(source, { target[1], 13 })
    vim.cmd.doautocmd('CursorMoved')
    vim.api.nvim_set_current_win(panel)
    assert(vim.wait(3000, function() return line('▶ overflow_add-' .. target[2]) ~= nil end))
  end
  vim.api.nvim_win_set_cursor(panel, { line('▶ overflow_add-index'), 0 })
  vim.api.nvim_feedkeys(vim.keycode('<CR>'), 'x', false)
  assert(vim.wait(3000, function() return vim.fn.expand('%:t') == 'Nodes.antt' end))
  assert(vim.fn.line('.') == 71)
  vim.cmd.RattleInfo()
  assert(not vim.api.nvim_win_is_valid(panel))
  vim.cmd.RattlePeek()
  assert(vim.wait(3000, function() return #vim.api.nvim_tabpage_list_wins(0) > 1 end))
  print('Proofline Infoview, pin, jump and preview passed')
end
local ok, err = xpcall(check, debug.traceback)
if not ok then print(err); vim.cmd('cquit!') end
vim.cmd('qa!')
