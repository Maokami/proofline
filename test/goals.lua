local api = vim.api
local function check()
  local path = assert(vim.env.RATTLE_ROOT) .. '/rattle/tests/programs/vec/app/src/main.rt'
  vim.cmd.edit(vim.fn.fnameescape(path))
  assert(vim.wait(5000, function() return vim.fn.exists(':RattleGoals') == 2 end))
  local function move(line)
    api.nvim_win_set_cursor(0, { line, 18 })
    vim.cmd.doautocmd('CursorMoved')
  end
  move(47)
  vim.cmd.RattleGoals()
  local panel
  for _, win in ipairs(api.nvim_tabpage_list_wins(0)) do
    if vim.bo[api.nvim_win_get_buf(win)].filetype == 'proofline' then panel = win end
  end
  assert(panel)
  local function contents()
    return table.concat(api.nvim_buf_get_lines(api.nvim_win_get_buf(panel), 0, -1, false), '\n')
  end
  local function find(text)
    return contents():find(text, 1, true)
  end
  local function await(text, timeout)
    assert(vim.wait(timeout or 5000, function() return find(text) ~= nil end), contents())
  end
  assert(find('generated goals') and find('Checking line 47'))
  await('⊢ (loop-index.total + sum.result) < (2 ^ 8)', 120000)
  await('▶ overflow_add-total')
  assert(find('Goal overflow_add-total') < find('Goal at-requires'))
  assert(find('Goal sum-requires') and find('Goal sum-smaller'))
  assert(find('Assumptions (') and find('requires : ⟦specs.sum self.now < 256⟧'))
  assert(find('Given') and find('loop-index-measure') and find('sum : { result : ℕ'))
  assert(find('inferred links') and find('Show that the sum fits'))
  vim.cmd.RattlePin()
  move(48)
  vim.wait(200)
  assert(find('Goal overflow_add-total'))
  vim.cmd.RattlePin()
  await('⊢ (loop-index.index + 1) < (address_space target)')
  assert(not find('Goal overflow_add-total'))
  move(47)
  move(50)
  await('Goal returns')
  assert(not find('sum : { result : ℕ') and not find('Goal overflow_add-index'))
  move(47)
  vim.cmd('RattleGoals!')
  assert(find('remaining goals') and find('Checking line 47'))
  assert(vim.wait(120000, function() return not find('Checking line') end), contents())
  assert(find('remaining goals') and find('No goals reported') and not find('Goal overflow_add-total'), contents())
  vim.cmd.RattleInfo()
  assert(not api.nvim_win_is_valid(panel))
  vim.cmd.RattleInfo()
  panel = vim.fn.win_getid(vim.fn.winnr('l'))
  await('▶ overflow_add-total')
  assert(not find('remaining goals') and not find('generated goals'))
  print('Proofline compiler goals, scoped assumptions, pin and follow passed')
end
local ok, err = xpcall(check, debug.traceback)
if not ok then print(err); vim.cmd('cquit!') end
vim.cmd('qa!')
