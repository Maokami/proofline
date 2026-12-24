local api = vim.api
local function run()
  vim.opt.runtimepath:append(vim.fn.getcwd())
  local info = require('proofline.info')
  local focus = require('proofline.focus')
  local source, buf = api.nvim_get_current_win(), api.nvim_get_current_buf()
  local root = vim.fn.tempname()
  api.nvim_buf_set_name(buf, root .. '/src/main.rt')
  vim.cmd('noautocmd setlocal filetype=rattle')
  api.nvim_buf_set_lines(buf, 0, -1, false, { 'test' })
  local client = { id = 10, offset_encoding = 'utf-16', config = { root_dir = root },
    attached_buffers = { [buf] = true } }
  local connected, stale, pending, checked = true, nil, nil, 0
  vim.lsp.get_clients = function(filter)
    return filter.name == 'rattle_lsp' and connected and { client } or {}
  end
  local loc = { uri = vim.uri_from_bufnr(buf), range = { start = { line = 0, character = 0 } } }
  local timeline = { { line = 0, name = 'unplaced' }, { line = 1, name = 'x' }, { line = 1, name = 'y' } }
  assert(focus.ordinal({ timeline = timeline }, timeline[1]) == '')
  assert(focus.ordinal({ timeline = timeline }, timeline[3]) == '  ·  2 / 2')
  assert(focus.ordinal({ goals = { timeline[3], timeline[3] } }, timeline[3]) == '')
  local function mockGoal(name)
    return { line = 1, name = name, given = {}, facts = {}, claim = 'True', proof = loc }
  end
  local driver, revision = 'unavailable', 7
  function client:request(method, params, callback)
    if method == 'proofline/info' then callback(nil, {})
    elseif method == 'proofline/goals' then
      callback(nil, { goals = { mockGoal('x'), mockGoal('y') }, timeline = timeline, preferred = 'y',
        status = 'no proof verdict', revision = revision, driver = driver, proofState = 'generated' })
    elseif method == 'proofline/explore' then
      assert(params.revision == revision)
      if params.action == 'summary' then stale = callback
      elseif params.action == 'references' then pending = callback
      else
        assert(params.action == 'children')
        pending = callback
      end
    elseif method == 'proofline/verify' then
      assert(params.textDocument.uri == loc.uri and params.revision == 7)
      checked = checked + 1
      pending = callback
    else error(method) end
    return true
  end
  info.attach(buf)
  vim.cmd.RattleGoals()
  local p = info.panel()
  local function panel() return table.concat(api.nvim_buf_get_lines(p.buf, 0, -1, false), '\n') end
  local function has(text) return panel():find(text, 1, true) end
  local function press(key) api.nvim_feedkeys(vim.keycode(key), 'x', false) end
  assert(has('Goal y  ·  2 / 2') and has('Typed driver unavailable'), panel())
  local first = stale
  driver = 'reused'
  vim.cmd.RattleGoals()
  local summary = { projections = { { label = 'ctx.requires' } }, helpers = {}, preview = string.rep('한', 70) }
  first(nil, { summary = summary })
  assert(not has('ctx.requires'))
  stale(nil, { summary = summary })
  assert(has('ctx.requires') and has('cached or shared'), panel())
  for _, width in ipairs({ 26, 60 }) do
    vim.o.columns = 148
    api.nvim_win_set_width(p.win, width)
    api.nvim_exec_autocmds('WinResized', {})
    local line = assert(panel():match('  한[^\n]+'))
    assert(vim.fn.strdisplaywidth(line) <= width, line)
  end
  api.nvim_set_current_win(p.win)
  press('D')
  local firstTree = pending
  press('D')
  firstTree(nil, { items = { { depth = 1, label = 'old', detail = 'outdated' } } })
  assert(not has('outdated') and not has('Dependencies · source candidates'))
  press('D')
  pending(nil, { items = { { depth = 1, label = 'helper', expandable = true, detail = 'candidate', path = {0} } } })
  local start = assert(has('▸ helper'))
  local _, n = panel():sub(1, start):gsub('\n', '')
  api.nvim_win_set_cursor(p.win, { n + 1, 0 })
  press('<Space>')
  local sub = pending
  press('<Space>')
  sub(nil, { items = { { depth = 2, label = 'old', detail = 'outdated' } } })
  assert(not has('outdated'))
  press('v')
  assert(checked == 1 and has('Checking crate theorem'))
  pending(nil, { status = 'detached', verified = true, detached = true })
  assert(has('detached') and #api.nvim_buf_get_extmarks(buf, api.nvim_get_namespaces()['proofline.theorem'], 0, -1, {}) == 0)
  press('p')
  press('v')
  assert(checked == 2)
  local other = api.nvim_create_buf(false, true)
  vim.bo[other].filetype = 'antt'
  api.nvim_exec_autocmds('TextChanged', { buffer = other })
  assert(not p.stale and has('Check superseded') and not has('Checking crate theorem'), panel())
  pending(nil, { status = 'old result', verified = true })
  assert(not has('old result'))
  press('v')
  press('v')
  assert(has('Checking crate theorem'))
  pending(nil, { status = 'Sources changed', stale = true, verified = false })
  assert(p.stale and has('Stale view') and not has('Checking crate theorem'))
  press('p')
  api.nvim_set_current_win(p.win)
  press('p')
  press('v')
  assert(checked == 5)
  api.nvim_buf_set_lines(buf, 0, 1, false, { 'changed' })
  api.nvim_exec_autocmds('TextChanged', { buffer = buf })
  pending(nil, { status = 'obsolete result', verified = true })
  assert(p.pinned and has('Stale view') and not has('obsolete result'), panel())
  press('v')
  assert(checked == 5)
  api.nvim_set_current_win(source)
  vim.cmd.RattlePin()
  connected = false
  stale(nil, { summary = summary })
  assert(not has('ctx.requires'))
  connected = true
  vim.cmd.RattleGoals()
  local function pinAndVerify()
    api.nvim_set_current_win(source)
    vim.cmd.RattleGoals()
    api.nvim_set_current_win(p.win)
    press('p')
    press('v')
    assert(has('Checking crate theorem'))
  end
  local function marks()
    return #api.nvim_buf_get_extmarks(buf, api.nvim_get_namespaces()['proofline.theorem'], 0, -1, {})
  end
  for _, example in ipairs({
    { status = 'flag only', verified = true },
    { status = 'empty trial', proofState = 'empty', verified = true, detached = false, revision = 7 },
    { status = 'other revision', proofState = 'crate', verified = true, detached = false, revision = 8 },
    { status = 'preview', proofState = 'preview', verified = true, detached = false, revision = 7 },
  }) do
    pinAndVerify()
    pending(nil, example)
    assert(marks() == 0, example.status)
  end
  pinAndVerify()
  pending(nil, { status = 'success', verified = true, proofState = 'crate', detached = false, revision = 7 })
  assert(has('success') and marks() > 0)
  local progress = require('proofline.progress')
  local saved = p.result.verification
  p.result.revision, p.result.verification = 6, nil
  p.redraw()
  assert(marks() > 0, 'drawing an older snapshot removed the current theorem')
  p.result.revision, p.result.verification = 7, saved
  p.redraw()
  pinAndVerify()
  pending(nil, { status = 'success', verified = true, proofState = 'crate', detached = false, revision = 7 })
  local late = stale
  press(']g')
  late(nil, { status = 'Sources changed' })
  assert(has('Stale view') and not has('success') and marks() == 0)
  pinAndVerify()
  pending(nil, { status = 'success', verified = true, proofState = 'crate', detached = false, revision = 7 })
  press('r')
  pending(nil, { items = {}, status = 'Sources changed' })
  assert(has('Stale view') and not has('success') and marks() == 0)
  pinAndVerify()
  api.nvim_win_set_buf(source, other)
  pending(nil, { status = 'wrong source', verified = true })
  api.nvim_win_set_buf(source, buf)
  assert(has('Stale view') and not has('Checking crate theorem') and marks() == 0)
  pinAndVerify()
  pending(nil, { status = 'success', verified = true, proofState = 'crate', detached = false, revision = 7 })
  assert(has('success') and marks() > 0)
  assert(progress.observe(client, { revision = 7, proofState = 'empty' }))
  assert(marks() > 0)
  api.nvim_set_current_win(source)
  vim.cmd('tab split')
  revision = 8
  vim.cmd.RattleGoals()
  assert(not has('success') and p.stale and marks() == 0, panel())
  assert(not progress.observe(client, { revision = 7, proofState = 'generated' }))
  vim.cmd.tabclose()
  api.nvim_set_current_win(source)
  vim.cmd.RattleGoals()
  local old = stale
  local copy = api.nvim_open_win(p.buf, true, { split = 'below', win = p.win })
  api.nvim_win_set_buf(p.win, other)
  vim.wo[p.win].winbar = 'Other'
  press('p')
  assert(vim.wo[p.win].winbar == 'Other' and not p.pinned)
  api.nvim_win_close(copy, true)
  api.nvim_set_current_win(source)
  assert(not info.panel() and not focus.owned(p))
  old(nil, { summary = summary })
  api.nvim_exec_autocmds('WinResized', {})
  vim.cmd.RattleInfo()
  assert(info.panel() and info.panel() ~= p and api.nvim_win_get_buf(p.win) == other)
  api.nvim_win_close(p.win, true)
  assert(info.panel())
  print('Focus ordering, resizing, missing driver, stale branches and scoped verification passed')
end
local ok, why = xpcall(run, debug.traceback)
if not ok then print(why); vim.cmd('cquit!') end
vim.cmd('qa!')
