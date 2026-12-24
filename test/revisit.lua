local api = vim.api
local function check()
  local root = assert(vim.env.RATTLE_ROOT) .. '/rattle/tests/programs/vec/app'
  local info = require('sidefang.info')
  local function file(path, line, word)
    vim.cmd.edit(vim.fn.fnameescape(root .. '/' .. path))
    assert(vim.wait(8000, function() return vim.fn.exists(':RattleRevisit') == 2 end))
    local text = api.nvim_buf_get_lines(0, line - 1, line, false)[1]
    api.nvim_win_set_cursor(0, { line, assert(text:find(word, 1, true)) - 1 })
  end
  local function contents()
    local panel = info.panel()
    return panel and table.concat(api.nvim_buf_get_lines(panel.buf, 0, -1, false), '\n') or ''
  end
  local function press(key)
    api.nvim_set_current_win(info.panel().win)
    api.nvim_feedkeys(vim.keycode(key), 'mx', false)
  end
  local function await(text)
    assert(vim.wait(150000, function() return contents():find(text, 1, true) ~= nil end), contents())
  end
  local function choose(count)
    local items, options, callback
    vim.ui.select = function(list, opts, fn) items, options, callback = list, opts, fn end
    vim.cmd.RattleRevisit()
    assert(vim.wait(8000, function() return items ~= nil end), 'Missing paths')
    assert(#items == count, vim.inspect(items))
    assert(options.prompt:find('Local source paths from', 1, true))
    for _, item in ipairs(items) do
      if item.field == 'overflow_add-total' then
        local label = options.format_item(item)
        assert(label:find('Nodes.antt:70', 1, true), label)
        assert((label:find('with_this_child', 1, true) ~= nil) == (count == 4), label)
        return function() callback(item) end
      end
    end
    error('Missing overflow path')
  end
  local function selected()
    assert(vim.wait(7000, function()
      return vim.fn.expand('%:t') == 'Nodes.antt' and vim.fn.line('.') == 70
        and vim.fn.exists(':RattleWorkbench') == 2
    end), 'Missing answer')
    assert(vim.w.sidefang_revisit.item.field == 'overflow_add-total')
  end
  vim.cmd('set columns=158 lines=52 hidden')
  file('proofs/Nodes.antt', 70, 'overflow_add-total')
  local proof = api.nvim_get_current_buf()
  file('src/main.rt', 41, '256')
  local source = api.nvim_get_current_buf()
  assert(vim.fn.maparg('\\R', 'n'):find('RattleRevisit', 1, true))
  local stale = choose(2)
  local notice, notify = nil, vim.notify
  vim.notify = function(s) notice = s end
  api.nvim_buf_set_lines(proof, 0, 0, false, { '-- unsaved edit elsewhere' })
  stale()
  assert(vim.wait(6000, function() return notice and notice:find('inputs changed', 1, true) end), notice)
  vim.notify = notify
  assert(api.nvim_get_current_buf() == source)
  api.nvim_buf_set_lines(proof, 0, 1, false, {})
  local bound = api.nvim_get_current_line()
  api.nvim_set_current_line((bound:gsub('256', '255')))
  choose(2)()
  selected()
  assert(vim.w.sidefang_revisit.seed == 'requires')
  assert(vim.bo[source].modified)
  api.nvim_buf_set_lines(source, 40, 41, false, { bound })
  print('Unsaved bound and stale target passed')
  file('proofs/Invariants.antt', 28, 'now.total')
  local invariant = api.nvim_get_current_buf()
  vim.o.hidden = false
  choose(4)()
  selected()
  assert(api.nvim_buf_is_loaded(invariant), 'Switching unloaded the invariant and lost the route')
  vim.o.hidden = true
  vim.cmd.RattleWorkbench()
  await('Revisit · inferred within this crate')
  await('→ with_this_child  ·  source only')
  assert(contents():find('→ overflow_add-total  ·  source only', 1, true))
  print('Matched inferred path')
  press('E')
  await('→ overflow_add-total  ·  printed 1')
  assert(contents():find('→ with_this_child  ·  source only', 1, true))
  assert(not info.panel().result.verification)
  print('Matched term within the answer')
  press('v')
  assert(vim.wait(310000, function()
    local status = info.panel().result.verification
    return status and status ~= 'Checking crate theorem…'
  end), contents())
  assert(contents():find('Crate theorem checked for compiler-selected obligations', 1, true), contents())
  assert(info.panel().result.receipt, contents())
  api.nvim_buf_set_lines(source, 40, 41, false, { bound .. ' ' })
  api.nvim_exec_autocmds('TextChanged', { buffer = source })
  assert(info.panel().stale)
  assert(not contents():find('Revisit ·', 1, true))
  print('Revisit path, fresh crate verification and invalidation passed')
end
local ok, err = xpcall(check, debug.traceback)
if not ok then print(err) vim.cmd('cquit!') end
vim.cmd('qa!')
