-- Run from the Sidefang root with the pinned checker and driver configured.
local api = vim.api
local function check()
  local root = vim.fn.getcwd() .. '/engine'
  vim.env.SIDEFANG_WORKSPACE, vim.env.PROOFLINE_WORKSPACE = root, root
  vim.cmd('set columns=160 lines=56 hidden')
  vim.cmd.edit(vim.fn.fnameescape(root .. '/src/main.rt'))
  local source, win = api.nvim_get_current_buf(), api.nvim_get_current_win()
  assert(vim.wait(10000, function() return vim.fn.exists(':RattleGoals') == 2 end))
  local function find(text)
    for index, line in ipairs(api.nvim_buf_get_lines(source, 0, -1, false)) do
      if line:find(text, 1, true) then return index end
    end
    error('Missing ' .. text)
  end
  local contract = find('ensures { result ≡ specs.scan text_eq')
  local loop = find('for x in base')
  api.nvim_win_set_cursor(win, { contract, 8 })
  vim.cmd.RattleGoals()
  local info = require('sidefang.info')
  local function panel()
    local view = info.panel()
    return view and table.concat(api.nvim_buf_get_lines(view.buf, 0, -1, false), '\n') or ''
  end
  assert(vim.wait(150000, function()
    local view = info.panel()
    return view and view.result and view.result.timeline and #view.result.timeline > 0
  end), panel())
  assert(info.panel().result.detached == false, panel())
  api.nvim_win_set_cursor(win, { loop, 8 })
  vim.cmd.doautocmd('CursorMoved')
  assert(vim.wait(10000, function() return panel():find('loop-x-init', 1, true) end), panel())
  local view = info.panel()
  api.nvim_set_current_win(view.win)
  api.nvim_feedkeys('q', 'mx', false)
  api.nvim_set_current_win(win)
  vim.ui.select = function(items, _, select)
    for _, item in ipairs(items) do
      if item.kind == 'invariant' and item.label == 'loop-x' then return select(item) end
    end
    error('Missing loop-x in ' .. vim.inspect(items))
  end
  vim.cmd.RattleInvariant()
  local file = root .. '/proofs/Invariants.antt'
  assert(vim.wait(10000, function()
    return vim.fn.expand('%:p') == file and vim.fn.exists(':RattleGoals') == 2
  end), vim.fn.expand('%:p'))
  local proof, line, original = api.nvim_get_current_buf(), vim.fn.line('.'), api.nvim_get_current_line()
  assert(original:find('loop-x =', 1, true), original)
  local function edit(replacement)
    api.nvim_set_current_buf(proof)
    api.nvim_buf_set_lines(proof, line - 1, line, false, { replacement })
    vim.cmd.doautocmd('TextChanged')
    api.nvim_set_current_buf(source)
  end
  local function marks()
    return api.nvim_buf_get_extmarks(source, api.nvim_create_namespace('sidefang.theorem'), 0, -1, { details = true })
  end
  local function verify(expected)
    local result
    vim.lsp.util.open_floating_preview = function(lines) result = table.concat(lines, '\n') end
    vim.cmd.RattleVerify()
    assert(vim.wait(310000, function() return result ~= nil end), 'Verification timed out')
    assert(result:find(expected, 1, true) and not result:find('detached', 1, true), result)
    return result
  end
  local broken, n = original:gsub('now%.state', 'now.missing_state')
  assert(n == 1)
  edit(broken)
  local failed = verify('Theorem check failed')
  assert(failed:find('missing_state', 1, true) and #marks() == 0, failed)
  edit(original)
  verify('Crate theorem checked')
  assert(#marks() == api.nvim_buf_line_count(source))
  assert(marks()[1][4].sign_hl_group == 'SidefangTheorem')
  edit(broken)
  assert(vim.wait(3000, function() return #marks() == 0 end), 'Old theorem survived the edit')
  edit(original)
  assert(vim.fn.readfile(file)[line] == original)
  print('Engine cancel contract → loop-x-init → invariant → failed edit → theorem → expired')
end
local ok, err = xpcall(check, debug.traceback)
if not ok then print(err) vim.cmd('cquit!') end
vim.cmd('qa!')
