local api = vim.api
local function check()
  local root = assert(vim.env.RATTLE_ROOT) .. '/rattle/tests/programs/vec/app'
  vim.cmd.edit(vim.fn.fnameescape(root .. '/src/main.rt'))
  local source = api.nvim_get_current_win()
  local function attached()
    assert(vim.wait(7000, function() return vim.fn.exists(':RattleWorkbench') == 2 end), 'attach: ' .. vim.fn.expand('%'))
  end
  local info = require('sidefang.info')
  local function contents()
    local panel = info.panel()
    if not panel then return 'Panel closed' end
    return table.concat(api.nvim_buf_get_lines(panel.buf, 0, -1, false), '\n')
  end
  local function await(text, timeout)
    assert(vim.wait(timeout or 5000, function() return contents():find(text, 1, true) ~= nil end), contents())
  end
  local function move(win, line, word)
    local text = api.nvim_buf_get_lines(api.nvim_win_get_buf(win), line - 1, line, false)[1]
    api.nvim_win_set_cursor(win, {line, assert(text:find(word, 1, true)) - 1})
    vim.cmd.doautocmd('CursorMoved')
  end
  attached()
  move(source, 47, 'sum(')
  vim.cmd('RattleGoals!')
  assert(vim.wait(120000, function() return info.panel().result.proofState == 'empty' end), contents())
  local select = vim.ui.select
  vim.ui.select = function(items, _, choose)
    assert(#items == 2 and items[2].label == 'sum-smaller', vim.inspect(items))
    choose(items[2])
  end
  vim.cmd.RattleWorkbench()
  await('▾ Goal sum-smaller  ·  3 / 4', 120000)
  vim.ui.select = select
  assert(not info.panel().remaining and info.panel().result.proofState == 'generated', contents())
  vim.cmd.RattleWorkbench()
  vim.cmd.RattleInfo()
  move(source, 47, '+=')
  vim.cmd.RattleWorkbench()
  await('step overflow_add-total', 120000)
  local proof = vim.fn.bufwinid(root .. '/proofs/Nodes.antt')
  assert(proof ~= -1 and api.nvim_win_get_cursor(proof)[1] == 70, vim.inspect(vim.fn.winlayout()))
  assert(#api.nvim_tabpage_list_wins(0) == 3)
  local example = vim.json.decode(table.concat(vim.fn.readfile('site/vec.json'), '\n'))
  local src = api.nvim_buf_get_lines(api.nvim_win_get_buf(source), 46, 47, false)[1]
  local proofs = api.nvim_buf_get_lines(api.nvim_win_get_buf(proof), 0, -1, false)
  local goals = info.panel().result.goals
  assert(vim.trim(src) == example.line and #goals == #example.goals)
  for i, goal in ipairs(goals) do
    local expected, answer = example.goals[i], example.answers[i]
    assert(goal.name == expected.name and goal.claim == expected.claim)
    assert(vim.deep_equal(goal.facts, expected.facts) and vim.deep_equal(goal.given, example.given))
    local anchor = goal.source.anchor
    assert(anchor.line == 46 and src:sub(anchor.character + 1, anchor.character + #expected.operation) == expected.operation)
    assert(goal.proof.range.start.line + 1 == answer.line and answer.field == goal.name)
    local code = vim.trim(table.concat(proofs, ' ', answer.line)):gsub('%s+', ' ')
    assert(code:find(answer.field .. ' = ' .. answer.term, 1, true) == 1, goal.name)
  end
  move(source, 48, '+=')
  await('step overflow_add-index')
  assert(api.nvim_win_get_cursor(proof)[1] == 71)
  move(source, 47, '+=')
  await('step overflow_add-total')
  assert(api.nvim_win_get_cursor(proof)[1] == 70)
  local function selected()
    local panel = info.panel()
    return assert(panel.goals[panel.selected].observation)
  end
  local observed = selected()
  assert(observed.schema == 'proofline.goal-link.v1' and observed.owner == 'impl-Node-sum')
  assert(observed.crate == 'app' and observed.mode == 'generated' and observed.name == 'overflow_add-total')
  api.nvim_set_current_win(proof)
  attached()
  move(proof, 70, 'known.sum')
  await('answer overflow_add-total')
  await('Goal overflow_add-total  ·  4 / 4')
  await('Referenced fields · source')
  assert(vim.deep_equal(observed, selected()), 'answer did not retain source observation')
  assert(contents():find('Assumptions (13)', 1, true) and contents():find('·  reused', 1, true), contents())
  local client = vim.lsp.get_clients({bufnr=0,name='rattle_lsp'})[1]
  local function request(method, extra)
    local params = vim.tbl_extend('force', vim.lsp.util.make_position_params(0, client.offset_encoding), extra or {})
    local reply = client:request_sync(method, params, 5000, api.nvim_get_current_buf())
    assert(reply and reply.result, vim.inspect(reply))
    return reply.result
  end
  assert(vim.deep_equal(request('proofline/pair').observation, observed))
  local scope = { action = 'references', revision = observed.revision, name = observed.name, observation = observed }
  assert(#request('proofline/explore', scope).items > 0)
  scope.observation = vim.tbl_extend('force', observed, { occurrence = observed.occurrence + 1 })
  assert(request('proofline/explore', scope).status:find('ambiguous'))
  local line
  for _, row in ipairs(info.panel().result.timeline) do
    if row.name == 'sum-smaller' then line = assert(row.proof).range.start.line + 1 end
  end
  move(proof, assert(line), 'sum-smaller')
  await('answer sum-smaller')
  local smaller = selected()
  api.nvim_set_current_win(source)
  vim.cmd.doautocmd('CursorMoved')
  await('· line 47')
  await('▾ Goal sum-smaller  ·  3 / 4')
  assert(vim.deep_equal(selected(), smaller) and not info.panel().result.answer)
  api.nvim_set_current_win(proof)
  move(proof, 70, 'value);')
  local hover = request('textDocument/hover')
  assert(hover.contents.value:find('result ≡ specs.sum self.now', 1, true), vim.inspect(hover))
  local function complete(line, input)
    local old = api.nvim_buf_get_lines(0, line - 1, line, false)[1]
    local text = old:match('^(.-λ known%.)') .. ' ' .. input
    api.nvim_buf_set_lines(0, line - 1, line, false, {text .. ' ;'})
    api.nvim_win_set_cursor(0, {line, #text})
    local items = request('textDocument/completion')
    api.nvim_buf_set_lines(0, line - 1, line, false, {old})
    local fields = {}
    for _, item in ipairs(items) do fields[item.label] = item end
    return fields
  end
  local roots = complete(70, 'known.')
  assert(roots.sum and roots.requires and roots['loop-index'], vim.inspect(roots))
  local nested = complete(70, 'known.sum.ensures.')
  assert(nested.value and nested.value.detail:find('result ≡ specs.sum self.now', 1, true), vim.inspect(nested))
  local partial = complete(70, 'known.loop-i')['loop-index']
  assert(partial and partial.textEdit.range['end'].character - partial.textEdit.range.start.character == 6)
  local before = complete(65, 'known.')
  assert(before.at and not before.sum, vim.inspect(before))
  move(proof, 65, 'known.requires')
  await('answer sum-requires')
  local linked = api.nvim_win_get_cursor(source)
  assert(linked[1] == 47 and api.nvim_buf_get_lines(api.nvim_win_get_buf(source),46,47,false)[1]:sub(linked[2]+1):match('^sum%('))
  assert(contents():find('Assumptions (12)', 1, true), contents())
  local original = api.nvim_buf_get_lines(0, 69, 70, false)[1]
  local unfinished = original:match('^(.-λ known%.)') .. ' ?goal;'
  api.nvim_buf_set_lines(0, 69, 70, false, { unfinished })
  move(proof, 70, '?goal')
  vim.cmd('RattleGoals!')
  await('⊢ known.loop-index.total + known.sum.result < 256', 120000)
  local function holes()
    return vim.tbl_filter(function(d) return d.code == 'hole' end, vim.diagnostic.get(0))
  end
  assert(vim.wait(3000, function() return #holes() == 1 end), contents())
  assert(holes()[1].lnum == 69 and holes()[1].col == unfinished:find('?goal', 1, true) - 1)
  local show, report = vim.lsp.util.open_floating_preview, nil
  vim.lsp.util.open_floating_preview = function(lines) report = table.concat(lines, '\n') end
  local function attempt(cmd, expected, result)
    report = nil
    vim.cmd(cmd)
    assert(vim.wait(310000, function() return report ~= nil end), cmd)
    assert(report:find(expected, 1, true), report)
    assert(api.nvim_get_current_line() == result, api.nvim_get_current_line())
  end
  local term = assert(original:match('λ known%. (.*);$'))
  assert(vim.fn.exists(':RattleTry') == 2)
  attempt('RattleTry! refl', 'Theorem check failed', unfinished)
  attempt('RattleTry ' .. term, 'Preview only', unfinished)
  assert(#holes() == 1)
  attempt('RattleTry! ' .. term, 'Applied in this buffer', original)
  vim.lsp.util.open_floating_preview = show
  vim.cmd('RattleGoals')
  await('answer overflow_add-total')
  assert(vim.wait(3000, function() return #holes() == 0 end))
  vim.cmd.RattleWorkbench()
  assert(api.nvim_get_current_win() == source and vim.bo[vim.fn.bufnr(root .. '/proofs/Nodes.antt')].modified)
  vim.cmd.edit(vim.fn.fnameescape(root .. '/proofs/Nodes.antt'))
  attached()
  move(source, 70, 'known.sum')
  vim.cmd.RattleWorkbench()
  await('answer overflow_add-total')
  local upper = vim.fn.bufwinid(root .. '/src/main.rt')
  assert(upper ~= -1 and api.nvim_win_get_cursor(upper)[1] == 47)
  vim.cmd.RattleWorkbench()
  print('Sidefang paired source, proof context, hover, nested completion and reverse jump passed')
end
local ok, err = xpcall(check, debug.traceback)
if not ok then print(err); vim.cmd('cquit!') end
vim.cmd('qa!')
