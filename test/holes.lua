local api = vim.api
local clients = vim.lsp.get_clients

local function check()
  local holes = require('proofline.holes')
  local root = vim.fn.tempname()
  local function proof(name, lines)
    local buf = api.nvim_create_buf(true, false)
    api.nvim_buf_set_name(buf, root .. '/proofs/' .. name .. '.antt')
    api.nvim_buf_set_lines(buf, 0, -1, false, lines)
    return buf
  end
  local lines = {}
  for i = 1, 69 do lines[i] = '' end
  lines[70] = '  overflow_add-total = λ known. ?한글;'
  lines[71] = '  overflow_add-index = λ known. (𝓁, ?one, ?two);'
  local nodes = proof('Nodes', lines)
  local other = proof('Other', { '  f = λ k. ?rest;' })
  local source = api.nvim_get_current_win()
  api.nvim_win_set_buf(source, nodes)
  local function issue(buf, row, word)
    local text = api.nvim_buf_get_lines(buf, row - 1, row, false)[1]
    local start = assert(text:find(word, 1, true)) - 1
    local function pos(byte)
      return { line = row - 1, character = vim.str_utfindex(text, 'utf-16', byte, true) }
    end
    return {
      uri = vim.uri_from_bufnr(buf), excerpt = text, range = { start = pos(start), ['end'] = pos(start + #word) },
      diagnostic = { code = 'hole', message = 'this hole needs `ℕ`\nknown : Facts' },
    }
  end
  local first, second, third, final = issue(nodes, 70, '?한글'), issue(nodes, 71, '?one'),
    issue(nodes, 71, '?two'), issue(other, 1, '?rest')
  local pending, notice, preview
  local client = { id = 5 }
  function client:request(method, params, reply)
    assert(method == 'proofline/goals' and params.remaining)
    pending = reply
    return true
  end
  local attached = true
  vim.lsp.get_clients = function(opts)
    if attached and opts.bufnr == nodes and opts.id == client.id then return { client } end
    return {}
  end
  vim.notify = function(message) notice = message end
  vim.lsp.util.open_floating_preview = function(text, _, opts)
    assert(opts.focus == false)
    preview = table.concat(text, '\n')
  end
  local result = {
    issues = { final, third, { diagnostic = { code = 'trial' } }, first, second }, revision = 17,
    origin = { client = client, buf = nodes, tick = api.nvim_buf_get_changedtick(nodes),
      params = vim.lsp.util.make_position_params(source, 'utf-16') },
  }
  local panel = {
    win = api.nvim_open_win(api.nvim_create_buf(false, true), false, { split = 'right' }),
    source = source, result = result, links = { second }, serial = 1,
  }
  panel.buf = api.nvim_win_get_buf(panel.win)
  panel.redraw = function() end
  local function jump(direction)
    pending = nil
    holes.jump(panel, direction)
    assert(pending, notice)
    return pending
  end
  local function reply()
    return { revision = result.revision, issues = vim.deepcopy(result.issues) }
  end
  local function expect(buf, row, word)
    assert(api.nvim_get_current_buf() == buf, notice)
    assert(vim.deep_equal(api.nvim_win_get_cursor(0), { row, api.nvim_get_current_line():find(word, 1, true) - 1 }), word)
  end
  local function go(direction, buf, row, word)
    jump(direction)(nil, reply())
    expect(buf, row, word)
  end
  api.nvim_win_set_cursor(source, { 70, 0 })
  go(1, nodes, 70, '?한글')
  panel.pinned = true
  go(1, nodes, 71, '?one')
  assert(preview == '⊢ ℕ\nknown : Facts', preview)
  panel.pinned, preview = false, nil
  go(1, nodes, 71, '?two')
  api.nvim_win_set_cursor(source, { 71, lines[71]:find('?two', 1, true) + 1 })
  go(-1, nodes, 71, '?one')
  api.nvim_set_current_win(panel.win)
  go(1, nodes, 71, '?two')
  go(1, other, 1, '?rest')
  assert(preview == '⊢ ℕ\nknown : Facts', preview)
  go(1, nodes, 70, '?한글')
  go(-1, other, 1, '?rest')
  assert(#api.nvim_tabpage_list_wins(0) == 3)
  go(-1, nodes, 71, '?two')

  local stale = jump(1)
  local next_reply = jump(-1)
  stale(nil, reply())
  expect(nodes, 71, '?two')
  next_reply(nil, reply())
  expect(nodes, 71, '?one')
  local function stays(change)
    local finish = jump(1)
    local fresh = reply()
    change(fresh)
    finish(nil, fresh)
    expect(nodes, 71, '?one')
  end
  stays(function(r) r.revision = 18 end)
  assert(panel.stale)
  panel.stale = false
  stays(function(r) r.issues[2].excerpt = 'changed' end)
  assert(panel.stale)
  panel.stale = false
  stays(function() panel.result = vim.deepcopy(result) end)
  panel.result = result
  stays(function() panel.serial = 2 end)
  stays(function() attached = false end)
  attached = true
  stays(function() panel.stale = true end)
  panel.stale = false
  local changed = jump(1)
  api.nvim_win_set_cursor(source, { 71, 0 })
  changed(nil, reply())
  assert(api.nvim_win_get_cursor(source)[2] == 0)
  go(-1, nodes, 70, '?한글')
  local pending_file = jump(-1)
  api.nvim_buf_set_lines(other, 1, 1, false, { '-- changed while checking' })
  pending_file(nil, reply())
  expect(nodes, 70, '?한글')
  api.nvim_buf_set_lines(other, 0, 1, false, { '  f = λ k. ?diff;' })
  jump(-1)(nil, reply())
  expect(nodes, 70, '?한글')
  local old = jump(1)
  api.nvim_buf_set_name(nodes, root .. '/proofs/New.antt')
  old(nil, reply())
  expect(nodes, 70, '?한글')
  pending = nil
  holes.jump(panel, 1)
  assert(not pending and notice:find('refresh'))
  assert(vim.deep_equal(lines, api.nvim_buf_get_lines(nodes, 0, -1, false)) and vim.bo[nodes].modified)
  api.nvim_buf_set_name(nodes, root .. '/proofs/Nodes.antt')
  local editing = jump(1)
  api.nvim_buf_set_lines(nodes, 0, 1, false, { '-- new proof' })
  editing(nil, reply())
  expect(nodes, 70, '?한글')
  print('Proofline hole navigation, Unicode, files, panel and stale snapshots passed')
end

local ok, err = xpcall(check, debug.traceback)
vim.lsp.get_clients = clients
if not ok then print(err); vim.cmd('cquit!') end
vim.cmd('qa!')
