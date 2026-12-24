local api = vim.api
local function check()
  local file = assert(vim.env.RATTLE_ROOT) .. '/rattle/tests/programs/vec/app/proofs/Nodes.antt'
  local disk = vim.fn.readfile(file)
  vim.cmd.edit(vim.fn.fnameescape(file))
  local source, buf = api.nvim_get_current_win(), api.nvim_get_current_buf()
  assert(vim.wait(7000, function() return vim.fn.exists(':RattleNextHole') == 2 end))
  local original = api.nvim_buf_get_lines(buf, 69, 71, true)
  local term = assert(original[1]:match('λ known%. (.*);$'))
  local edits = {
    (original[1]:gsub('λ known%. .*;', 'λ known. ?target+tail;')),
    (original[2]:gsub('λ known%. .*;', 'λ known. ?other;')),
  }
  api.nvim_buf_set_lines(buf, 69, 71, true, edits)
  local function position(line)
    return { line, assert(edits[line - 69]:find('?', 1, true)) - 1 }
  end
  api.nvim_win_set_cursor(source, position(70))
  vim.cmd('RattleGoals!')
  local info = require('proofline.info')
  local panel = assert(info.panel())
  local function contents()
    return table.concat(api.nvim_buf_get_lines(panel.buf, 0, -1, false), '\n')
  end
  local function await(value, ms)
    assert(vim.wait(ms or 6000, function() return contents():find(value, 1, true) end), contents())
  end
  local function diagnostics()
    return vim.tbl_filter(function(d) return d.code == 'hole' end, vim.diagnostic.get(buf))
  end
  local leader = vim.g.maplocalleader or '\\'
  assert(vim.fn.maparg(leader .. 'n', 'n'):find('RattleNextHole'))
  assert(vim.fn.maparg(leader .. 'N', 'n'):find('RattlePrevHole'))
  await('Hole 1 / 2', 120000)
  await('⊢ known.loop-index.total + known.sum.result < 256')
  assert(vim.wait(3000, function() return #diagnostics() == 2 end), contents())
  local function jump(key, line)
    api.nvim_feedkeys(vim.keycode(key), 'x', false)
    assert(vim.wait(6000, function()
      return api.nvim_get_current_win() == source and vim.deep_equal(api.nvim_win_get_cursor(source), position(line))
    end), key .. ' · ' .. contents())
    vim.cmd.doautocmd('CursorMoved')
    await(('Hole %d / 2'):format(line - 69))
  end
  jump(leader .. 'n', 71)
  await('⊢ known.loop-index.index + 1 <')
  jump(leader .. 'N', 70)
  api.nvim_set_current_win(panel.win)
  jump(']h', 71)
  api.nvim_set_current_win(panel.win)
  jump('[h', 70)

  local show, preview = vim.lsp.util.open_floating_preview
  vim.lsp.util.open_floating_preview = function(lines) preview = table.concat(lines, '\n') end
  local function candidate(expression, message)
    preview = nil
    vim.cmd('RattleTry! ' .. expression)
    assert(vim.wait(310000, function() return preview ~= nil end), contents())
    assert(preview:find(message, 1, true) and not preview:find('Applied in this buffer'), preview)
    assert(vim.deep_equal(edits, api.nvim_buf_get_lines(buf, 69, 71, true)))
    assert(#diagnostics() == 2)
    assert(#api.nvim_buf_get_extmarks(buf, api.nvim_create_namespace('proofline.theorem'), 0, -1, {}) == 0)
  end
  local select, input = vim.ui.select, vim.ui.input
  local offered, suggested
  vim.ui.select = function(items, opts, choose)
    assert(opts.prompt:find('unchecked') and items[1].application == 'known')
    for _, item in ipairs(items) do
      if item.application == 'with_this_child _' then
        offered = opts.format_item(item)
        choose(item)
        return
      end
    end
    error(vim.inspect(items))
  end
  vim.ui.input = function(opts, done)
    suggested = opts.default
    done('known.requires')
  end
  assert(vim.fn.maparg(leader .. 'L', 'n'):find('RattleSuggest'))
  api.nvim_feedkeys(vim.keycode(leader .. 'L'), 'x', false)
  assert(vim.wait(6000, function() return suggested ~= nil end), contents())
  assert(suggested == 'with_this_child _' and offered:find('Source line') and offered:find('impl%-Node%-sum'))
  assert(vim.wait(310000, function() return preview ~= nil end), contents())
  assert(preview:find('Diagnostic at candidate · proofs/Nodes.antt:70', 1, true), preview)
  assert(vim.deep_equal(edits, api.nvim_buf_get_lines(buf, 69, 71, true)))
  vim.ui.select, vim.ui.input = select, input
  candidate('known.requires', 'Diagnostic at candidate · proofs/Nodes.antt:70')
  candidate(term, 'Only other holes reported · proofs/Nodes.antt:71')
  candidate('?inner', 'Candidate inconclusive')
  vim.lsp.util.open_floating_preview = show
  assert(vim.deep_equal(disk, vim.fn.readfile(file)))
  print('Proofline two-hole navigation, candidate attribution and unchanged theorem state passed')
end
local ok, err = xpcall(check, debug.traceback)
if not ok then print(err); vim.cmd('cquit!') end
vim.cmd('qa!')
