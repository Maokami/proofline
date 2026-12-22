local api = vim.api
local function check()
  local path = assert(vim.env.RATTLE_ROOT) .. '/rattle/tests/programs/vec/app/src/main.rt'
  vim.cmd.edit(vim.fn.fnameescape(path))
  assert(vim.wait(5000, function() return vim.fn.exists(':RattleGoals') == 2 end))
  local source = api.nvim_get_current_win()
  local function move(line, column)
    api.nvim_win_set_cursor(0, { line, column or 18 })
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
  local trial = assert(api.nvim_get_namespaces()['proofline.trial'])
  local function signs()
    local marks = api.nvim_buf_get_extmarks(api.nvim_win_get_buf(source), trial, 0, -1, { details = true })
    local by_line = {}
    for _, m in ipairs(marks) do by_line[m[2] + 1] = m[4].sign_hl_group end
    return by_line
  end
  assert(vim.wait(5000, function() return signs()[47] == 'ProoflinePending' end), contents())
  local pending = signs()
  assert(not pending[39] and not pending[52])
  for i = 40, 51 do assert(pending[i] == 'ProoflinePending', i) end
  await('⊢ (loop-index.total + sum.result) < (2 ^ 8)', 120000)
  assert(signs()[47] == 'ProoflineGenerated' and not signs()[40])
  await('▶ overflow_add-total')
  assert(find('Goal overflow_add-total') < find('Goal at-requires'))
  assert(find('Goal sum-requires') and find('Goal sum-smaller'))
  assert(find('inferred links') and find('Show that the sum fits'))
  assert(find('▾ Goal overflow_add-total') and find('▸ Goal at-requires'))
  local function press(key, label)
    if label then
      local start = assert(find(label), label)
      local _, count = contents():sub(1, start):gsub('\n', '')
      api.nvim_win_set_cursor(panel, { count + 1, 0 })
    end
    api.nvim_feedkeys(vim.keycode(key), 'x', false)
  end
  api.nvim_set_current_win(panel)
  press('<CR>', 'Given (')
  assert(find('▾ Given') and find('given loop-index-measure'))
  press('<CR>', 'Assumptions (')
  assert(find('args : { self') and find('sum : { result : ℕ'))
  press('<CR>', 'requires :')
  assert(find('requires : ⟦specs.sum self.now < 256⟧ where self = args.self'))
  press(']g')
  assert(find('▾ Goal at-requires') and not find('⊢ (loop-index.total'))
  press('[g')
  assert(find('▾ Goal overflow_add-total'))
  press('<CR>', 'Goal sum-smaller')
  assert(find('▾ Goal sum-smaller') and find('⊢ (impl-Node-sum-total_if'))
  press('<CR>')
  assert(not find('⊢ '))
  api.nvim_set_current_win(source)
  move(47, api.nvim_get_current_line():find('at(', 1, true) - 1)
  await('▾ Goal at-requires')
  move(47)
  await('▾ Goal overflow_add-total')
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
  api.nvim_set_current_win(panel)
  press('<CR>', 'Assumptions (')
  assert(find('loop-index-test') and not find('sum : { result : ℕ') and not find('Goal overflow_add-index'))
  api.nvim_set_current_win(source)
  move(47)
  vim.cmd('RattleGoals!')
  assert(find('remaining goals') and find('Checking line 47'))
  assert(vim.wait(120000, function() return not find('Checking line') end), contents())
  assert(find('remaining goals') and find('No goals reported') and not find('Goal overflow_add-total'), contents())
  vim.cmd.RattleInfo()
  assert(not api.nvim_win_is_valid(panel) and not next(signs()))
  vim.cmd.RattleInfo()
  panel = vim.fn.win_getid(vim.fn.winnr('l'))
  await('▶ overflow_add-total')
  assert(not find('remaining goals') and not find('generated goals'))
  print('Proofline compiler goals, scoped assumptions, pin and follow passed')
end
local ok, err = xpcall(check, debug.traceback)
if not ok then print(err); vim.cmd('cquit!') end
vim.cmd('qa!')
