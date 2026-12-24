local api = vim.api
local function check()
  vim.opt.runtimepath:append(vim.fn.getcwd())
  local info = require('proofline.info')
  local workbench = require('proofline.workbench')
  local pending, notice
  local client = { id = 1, offset_encoding = 'utf-16' }
  function client:request(method, _, reply)
    if method == 'proofline/pair' then pending = reply
    elseif method == 'proofline/info' then reply(nil, {})
    elseif method == 'proofline/goals' then reply(nil, { status = 'Trial', goals = {} })
    else error(method) end
    return true
  end
  vim.lsp.get_clients = function(opts) return opts.name == 'rattle_lsp' and { client } or {} end
  vim.notify = function(message) notice = message end
  local function fixture(ft, suffix, line)
    local buf = api.nvim_create_buf(true, false)
    api.nvim_buf_set_name(buf, vim.fn.tempname() .. suffix)
    api.nvim_buf_set_lines(buf, 0, -1, false, { '', line })
    api.nvim_buf_call(buf, function() vim.cmd('noautocmd setlocal filetype=' .. ft) end)
    info.attach(buf)
    api.nvim_buf_create_user_command(buf, 'RattleWorkbench', workbench.open, {})
    return buf, { uri = vim.uri_from_bufnr(buf), range = { start = { line = 1, character = 3 } } }
  end
  local source, rt = fixture('rattle', '.rt', '   total += 1;')
  local proof, antt = fixture('antt', '/proofs/Nodes.antt', '𝓁 λ known. refl')
  local pair = { source = rt, proof = antt }
  local origin = api.nvim_get_current_win()
  local function open()
    vim.cmd.RattleWorkbench()
    pending(nil, pair)
    assert(api.nvim_get_current_win() == origin, notice)
  end
  local function windows() return api.nvim_tabpage_list_wins(0) end
  api.nvim_win_set_buf(origin, source)
  open()
  local lower = vim.fn.bufwinid(proof)
  assert(lower ~= -1 and #windows() == 3, notice)
  assert(vim.deep_equal(vim.fn.winlayout(), { 'row', {
    { 'col', { { 'leaf', origin }, { 'leaf', lower } } }, { 'leaf', info.panel().win },
  } }))
  assert(vim.deep_equal(api.nvim_win_get_cursor(lower), { 2, 5 }))
  api.nvim_set_current_win(lower)
  api.nvim_buf_set_lines(proof, 0, 1, false, { 'unsaved' })
  vim.cmd.RattleWorkbench()
  assert(#windows() == 1 and api.nvim_get_current_win() == origin)
  assert(vim.bo[proof].modified and api.nvim_buf_get_lines(proof, 0, 1, false)[1] == 'unsaved')

  api.nvim_win_set_buf(origin, proof)
  vim.cmd.RattleInfo()
  local kept = info.panel()
  open()
  local upper = vim.fn.bufwinid(source)
  assert(kept.remaining == false and api.nvim_win_get_position(upper)[1] < api.nvim_win_get_position(origin)[1])
  vim.cmd.RattleWorkbench()
  assert(#windows() == 2 and info.panel() == kept)
  vim.cmd.RattlePin()
  open()
  assert(kept.pinned and notice:find('pinned'))
  vim.cmd.RattleWorkbench()
  assert(kept.pinned)
  vim.cmd.RattleInfo()

  open()
  vim.cmd.RattlePin()
  vim.cmd.RattleWorkbench()
  assert(#windows() == 2 and info.panel().pinned)
  vim.cmd.RattleInfo()

  open()
  api.nvim_win_hide(vim.fn.bufwinid(source))
  vim.cmd.RattleInfo()
  assert(#windows() == 1)
  open()
  assert(#windows() == 3)
  vim.cmd.RattleWorkbench()

  local existing = api.nvim_open_win(source, false, { split = 'above', win = origin })
  open()
  assert(#windows() == 3)
  vim.cmd.RattleWorkbench()
  assert(#windows() == 2 and api.nvim_win_is_valid(existing))
  api.nvim_win_hide(existing)

  open()
  local other = api.nvim_create_buf(true, false)
  api.nvim_win_set_buf(vim.fn.bufwinid(source), other)
  vim.cmd.RattleWorkbench()
  assert(#windows() == 2 and vim.fn.bufwinid(other) ~= -1)
  api.nvim_win_hide(vim.fn.bufwinid(other))

  vim.cmd.RattleWorkbench()
  api.nvim_win_set_cursor(origin, { 2, 0 })
  pending(nil, pair)
  assert(#windows() == 1)
  vim.cmd.RattleWorkbench()
  api.nvim_buf_set_lines(proof, 0, 1, false, { 'changed' })
  pending(nil, pair)
  assert(#windows() == 1)
  vim.cmd.RattleWorkbench()
  local cancelled = pending
  vim.cmd.RattleWorkbench()
  vim.cmd.RattleWorkbench()
  cancelled(nil, pair)
  assert(#windows() == 1)
  pending(nil, { status = 'Ambiguous answer' })
  assert(#windows() == 1 and notice:find('Ambiguous answer'))
  api.nvim_win_set_buf(origin, source)
  local choose
  vim.ui.select = function(items, opts, callback)
    assert(#items == 2 and opts.format_item(items[2]) == 'sum-smaller')
    choose = function() callback(items[2]) end
  end
  local choices = { pairs = {
    { label = 'sum-requires', source = rt, proof = antt, observation = { name = 'sum-requires', revision = 1 } },
    { label = 'sum-smaller', source = rt, proof = antt, observation = { name = 'sum-smaller', revision = 1 } },
  } }
  vim.cmd.RattleWorkbench()
  pending(nil, choices)
  api.nvim_win_set_cursor(origin, { 2, 2 })
  choose()
  assert(#windows() == 1, 'stale picker opened a pair')
  vim.cmd.RattleWorkbench()
  pending(nil, choices)
  choose()
  local changed = vim.deepcopy(choices)
  changed.pairs[2].observation.revision = 2
  pending(nil, changed)
  assert(#windows() == 1 and notice:find('selection changed'), 'same label from a later snapshot was accepted')
  vim.cmd('RattleGoals!')
  assert(info.panel().remaining)
  vim.cmd.RattleWorkbench()
  pending(nil, choices)
  choose()
  pending(nil, choices)
  assert(#windows() == 3 and info.panel().target.name == 'sum-smaller')
  assert(info.panel().remaining == false, 'paired goals belong to the generated trial')
  vim.cmd.RattleWorkbench()
  vim.cmd.RattleInfo()
  vim.cmd.RattleWorkbench()
  pending(nil, { goalsOnly = true, status = 'No unique source-to-proof link' })
  assert(#windows() == 2 and notice:find('No unique source') and info.panel().remaining == false)
  vim.cmd.RattleWorkbench()
  assert(#windows() == 1)

  local record = { '  returns = tt;', '}' }
  api.nvim_buf_set_lines(proof, 0, -1, false, record)
  local missing = {
    label = 'sum-smaller', source = rt, missing = true, observation = choices.pairs[2].observation,
    proof = { uri = antt.uri, range = { start = { line = 1, character = 0 } } },
    draft = { text = '  sum-smaller = ?goal;', digest = vim.fn.sha256(table.concat(record, '\n')) },
  }
  local confirm
  vim.ui.select = function(items, opts, callback)
    if opts.format_item then
      assert(opts.format_item(items[2]) == 'sum-smaller · missing answer')
      callback(items[2])
      return
    end
    assert(items[1] == 'Keep unchanged' and items[2]:find(missing.draft.text, 1, true))
    confirm = function(index) callback(items[index]) end
  end
  local function preview()
    confirm = nil
    vim.cmd.RattleWorkbench()
    pending(nil, { pairs = { pair, missing } })
    pending(nil, { pairs = { pair, missing } })
    assert(confirm and #windows() == 3 and api.nvim_get_current_win() == origin, notice)
    assert(vim.deep_equal(record, api.nvim_buf_get_lines(proof, 0, -1, false)))
  end
  preview()
  confirm(1)
  vim.cmd.RattleWorkbench()
  preview()
  api.nvim_buf_set_lines(proof, 0, 1, false, { '  changed = tt;' })
  confirm(2)
  assert(notice:find('expired') and api.nvim_buf_line_count(proof) == 2)
  vim.cmd.RattleWorkbench()
  api.nvim_buf_set_lines(proof, 0, -1, false, record)

  preview()
  api.nvim_win_set_cursor(vim.fn.bufwinid(proof), { 1, 0 })
  confirm(2)
  assert(notice:find('expired') and api.nvim_buf_line_count(proof) == 2)
  vim.cmd.RattleWorkbench()
  preview()
  confirm(2)
  vim.bo[proof].readonly = true
  pending(nil, missing)
  assert(notice:find('read%-only') and api.nvim_buf_line_count(proof) == 2)
  vim.bo[proof].readonly = false
  vim.cmd.RattleWorkbench()

  preview()
  confirm(2)
  pending(nil, pair)
  assert(notice:find('target changed') and api.nvim_buf_line_count(proof) == 2)
  vim.cmd.RattleWorkbench()
  preview()
  confirm(2)
  vim.cmd.RattleWorkbench()
  pending(nil, missing)
  assert(#windows() == 1 and api.nvim_buf_line_count(proof) == 2)
  preview()
  confirm(2)
  pending(nil, vim.deepcopy({ pairs = { pair, missing } }))
  assert(api.nvim_buf_get_lines(proof, 1, 2, false)[1] == missing.draft.text)
  assert(api.nvim_get_current_win() == origin and vim.bo[proof].modified)
  vim.cmd.RattleWorkbench()
  assert(#windows() == 1)
  print('Proofline workbench layout, ownership, pins, stale replies and unsaved buffers passed')
end
local ok, err = xpcall(check, debug.traceback)
if not ok then print(err); vim.cmd('cquit!') end
vim.cmd('qa!')
