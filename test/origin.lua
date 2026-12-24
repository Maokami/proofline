-- Run explicitly with the private compiler builds. The standard test job has no producer.
local api = vim.api
local function check()
  local root = assert(vim.env.RATTLE_ROOT) .. '/rattle/tests/programs/vec/app'
  assert(vim.env.SIDEFANG_ORIGIN_BUILD and vim.env.SIDEFANG_CHECKER_BUILD)
  local info = require('sidefang.info')
  local function lines()
    local panel = info.panel()
    return panel and api.nvim_buf_get_lines(panel.buf, 0, -1, false) or {}
  end
  local function contents() return table.concat(lines(), '\n') end
  local function press(key)
    api.nvim_set_current_win(info.panel().win)
    api.nvim_feedkeys(vim.keycode(key), 'mx', false)
  end
  vim.cmd('set columns=162 lines=52')
  vim.cmd.edit(vim.fn.fnameescape(root .. '/proofs/Nodes.antt'))
  assert(vim.wait(8000, function() return vim.fn.exists(':RattleWorkbench') == 2 end))
  api.nvim_win_set_cursor(0, { 70, 4 })
  vim.cmd.RattleWorkbench()
  assert(vim.wait(120000, function()
    return contents():find('answer overflow_add-total', 1, true) ~= nil
  end), contents())
  assert(contents():find('O origin', 1, true), contents())
  press('O')
  assert(info.panel().trace and info.panel().trace.action == 'origin')
  assert(vim.wait(315000, function()
    local trace = info.panel().trace
    return trace and not trace.pending
  end), contents())
  local result = assert(info.panel().trace.report, contents())
  assert(result.owner == 'impl-Node-sum' and result.name == 'overflow_add-total')
  assert(result.mode == 'generated' and result.point and result.nodes > 0)
  assert(#result.context > 0 and not info.panel().result.verification)
  assert(result.location and result.location.range.start.line == 46, contents())
  assert(result.point == 17 and result.nodes == 121 and #result.context == 14 and result.route == 'tactic')
  assert(result.timing and result.timing.control > 0 and result.timing.producer > 0)
  print(('Theorem times · control %.2fs · producer %.2fs · full inspection %.2fs')
    :format(result.timing.control / 1000, result.timing.producer / 1000, result.timing.total / 1000))
  assert(result.claim == '(loop-index.total + sum.result) < (2 ^ 8)')
  local index
  for i, row in ipairs(lines()) do
    if row:find('Statement span', 1, true) then index = i break end
  end
  api.nvim_win_set_cursor(info.panel().win, { assert(index, contents()), 0 })
  press('<CR>')
  assert(vim.fn.expand('%:p') == root .. '/src/main.rt' and vim.fn.line('.') == 47)
  local range = result.location.range
  local line = api.nvim_get_current_line()
  local expression = line:sub(vim.str_byteindex(line, 'utf-16', range.start.character, true) + 1,
    vim.str_byteindex(line, 'utf-16', range['end'].character, true))
  assert(expression == 'total += self.children.at(index).sum()', expression)
  print(('Matched %s, point %d, %d binders, %d nodes, route %s, reverse jump to line 47')
    :format(result.owner, result.point, #result.context, result.nodes, result.route))
end
local ok, err = xpcall(check, debug.traceback)
if not ok then print(err) vim.cmd('cquit!') end
vim.cmd('qa!')
