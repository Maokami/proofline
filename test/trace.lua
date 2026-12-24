local api = vim.api
local function check()
  local root = assert(vim.env.RATTLE_ROOT) .. '/rattle/tests/programs/vec/app'
  local info = require('sidefang.info')
  vim.cmd('set columns=158 lines=48')
  vim.cmd.edit(vim.fn.fnameescape(root .. '/src/main.rt'))
  assert(vim.wait(8000, function() return vim.fn.exists(':RattleWorkbench') == 2 end))
  local function contents()
    local panel = info.panel()
    return panel and table.concat(api.nvim_buf_get_lines(panel.buf, 0, -1, false), '\n') or ''
  end
  local function await(text)
    assert(vim.wait(120000, function() return contents():find(text, 1, true) ~= nil end), contents())
  end
  local function press(key)
    api.nvim_set_current_win(info.panel().win)
    api.nvim_feedkeys(vim.keycode(key), 'mx', false)
  end
  api.nvim_win_set_cursor(0, { 47, 18 })
  vim.cmd.RattleWorkbench()
  await('step overflow_add-total')
  local proof = vim.fn.bufwinid(root .. '/proofs/Nodes.antt')
  assert(proof > 0)
  local buf = api.nvim_win_get_buf(proof)
  local function select_answer(line, name)
    api.nvim_set_current_win(proof)
    api.nvim_win_set_cursor(proof, { line, 4 })
    vim.cmd.doautocmd('CursorMoved')
    assert(vim.wait(15000, function()
      local p = info.panel()
      return not p.stale and p.result.answer == name and p.result.origin.buf == buf
        and p.result.origin.tick == api.nvim_buf_get_changedtick(buf)
    end), contents())
  end
  local function child(tree, name)
    for _, item in ipairs(tree.items) do
      if item.label == name then return item end
    end
    error('Missing ' .. name .. ' in ' .. contents())
  end
  local function trace(evidence)
    press('E')
    assert(info.panel().trace, contents())
    assert(vim.wait(120000, function()
      local t = info.panel().trace
      return t and not t.pending
    end), contents())
    local tree = info.panel().trace.tree
    assert(tree and tree.evidence == evidence, contents())
    assert(not info.panel().result.verification)
    print('Trace', info.panel().trace.goal.name, tree.evidence)
    return tree
  end
  if not vim.env.SIDEFANG_ORIGIN_BUILD or not vim.env.SIDEFANG_CHECKER_BUILD then
    assert(not contents():find('O origin', 1, true))
    press('O')
    await('No origin producer configured')
    assert(not info.panel().trace.report and not info.panel().result.verification)
    press('D')
    assert(not info.panel().trace)
    press('D')
    await('Dependencies · source candidates')
  end
  local first = trace('printed')
  local helper = child(first, 'with_this_child')
  assert(helper.written == 1 and helper.printed == 1)
  assert(child(first, 'known.requires').printed == nil)
  local next_term = child(helper.branch, 'sum_from-next')
  assert(next_term.printed == 1 and next_term.declaration.uri:match('Trees.antt$'))
  assert(child(helper.branch, 'known.loop-index.invariant').declaration.uri:match('Invariants.antt$'))
  for i, line in ipairs(api.nvim_buf_get_lines(info.panel().buf, 0, -1, false)) do
    if line:find('▸ with_this_child', 1, true) then
      api.nvim_win_set_cursor(0, { i, 0 })
      press('<Space>')
      break
    end
  end
  await('sum_from-next')
  assert(contents():find('printed 1', 1, true))
  select_answer(76, 'loop-index-preserved')
  local twice = child(trace('printed'), 'with_this_child')
  assert(twice.written == 1 and twice.printed == 2)
  await('printed 2')

  -- Unsaved edits only. The extra argument disappears from the printed term.
  local line = api.nvim_buf_get_lines(buf, 70, 71, false)[1]
  local function replace(name)
    local changed = line:gsub('omega only %(', 'omega only (' .. name .. ' known.at-sum-requires, ')
    assert(changed ~= line)
    api.nvim_set_current_win(proof)
    api.nvim_buf_set_lines(buf, 70, 71, false, { changed })
    vim.cmd.doautocmd('TextChanged')
    select_answer(71, 'overflow_add-index')
  end
  replace('with_this_child')
  local extra = child(trace('printed'), 'with_this_child')
  assert(extra.written == 1 and extra.printed == 0)
  await('printed 0')
  replace('missing_child')
  local refused = trace('source')
  for _, node in ipairs(refused.items) do assert(node.printed == nil) end
  assert(not contents():find('printed 0', 1, true))
  print('Selected proof trial and printed AnTT terms passed · 1, 2, 0, unavailable')
end
local ok, err = xpcall(check, debug.traceback)
if not ok then print(err) vim.cmd('cquit!') end
vim.cmd('qa!')
