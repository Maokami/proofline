local api = vim.api
local function run()
  vim.opt.runtimepath:append(vim.fn.getcwd())
  local info = require('sidefang.info')
  local focus = require('sidefang.focus')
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
  local loc = { uri = vim.uri_from_bufnr(buf), range = {
    start = { line = 0, character = 0 }, ['end'] = { line = 0, character = 4 } } }
  local timeline = { { line = 0, name = 'unplaced' }, { line = 1, name = 'x' }, { line = 1, name = 'y' } }
  assert(focus.ordinal({ timeline = timeline }, timeline[1]) == '')
  assert(focus.ordinal({ timeline = timeline }, timeline[3]) == '  ·  2 / 2')
  assert(focus.ordinal({ goals = { timeline[3], timeline[3] } }, timeline[3]) == '')
  local function mockGoal(name)
    return { line = 1, name = name, given = {}, facts = {}, claim = 'True', proof = loc,
      observation = { name = name, revision = 7 } }
  end
  local driver, revision = 'unavailable', 7
  local traces, origins, children = {}, {}, 0
  function client:request(method, params, callback, request_buf)
    if method == 'proofline/info' then callback(nil, {})
    elseif method == 'proofline/goals' then
      assert(request_buf == nil, 'flush pending source and proof edits')
      callback(nil, { goals = { mockGoal('x'), mockGoal('y') }, timeline = timeline, preferred = 'y',
        status = 'no proof verdict', revision = revision, driver = driver, proofState = 'generated' })
    elseif method == 'proofline/explore' then
      assert(params.revision == revision)
      if params.action == 'summary' then stale = callback
      elseif params.action == 'references' then pending = callback
      elseif params.action == 'origin' then
        assert(request_buf == nil and params.observation.name == params.name)
        origins[#origins + 1] = callback
      elseif params.action == 'trace' then
        assert(params.path == nil and params.observation.name == params.name and not request_buf)
        traces[#traces + 1] = callback
      else
        assert(params.action == 'children')
        children = children + 1
        pending = callback
      end
    elseif method == 'proofline/revisit' then
      assert(request_buf == nil)
      callback(nil, { revision = revision, status = 'Select a requires clause or a loop invariant field' })
    elseif method == 'proofline/verify' then
      assert(request_buf == nil, 'flush all inputs before verification')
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
  assert(not has('outdated') and #traces == 0)
  local printed = {
    evidence = 'printed', note = 'Partial trace', items = {
      { depth = 1, label = 'with_this_child', detail = 'candidate', written = 1, printed = 2,
        declaration = loc, branch = { truncated = true, items = {
          { depth = 2, label = 'sum_from-next', detail = 'candidate', written = 1, printed = 1 },
          { depth = 2, label = 'seen', detail = 'Already shown', written = 1, declaration = loc },
          { depth = 2, label = 'back', detail = 'Cycle', written = 1, declaration = loc },
          { depth = 2, label = 'last', detail = 'Depth limit', written = 1, declaration = loc },
        } } },
      { depth = 1, label = 'surplus', detail = 'candidate', written = 1, printed = 0 },
    },
  }
  local function on(text)
    local _, line = panel():sub(1, assert(has(text), panel())):gsub('\n', '')
    api.nvim_win_set_cursor(p.win, { line + 1, 0 })
  end
  assert(vim.fn.maparg('E', 'n', false, true).desc:find('Request a trace'))
  local before = children
  press('E')
  press('E')
  assert(#traces == 1 and has('Checking trace') and has('▸ helper'))
  traces[1](nil, vim.deepcopy(printed))
  assert(has('Trace · source candidates + printed terms') and has('Partial trace') and not has('▸ helper'))
  assert(has('written 1 · printed 2') and has('written 1 · printed 0') and not has('sum_from-next'))
  assert(has('no proof verdict') and checked == 0)
  on('▸ with_this_child')
  assert(p.links[api.nvim_win_get_cursor(p.win)[1]].uri == loc.uri)
  press('<Space>')
  assert(has('sum_from-next') and has('written 1 · printed 1') and has('printed unavailable'))
  assert(has('Cycle') and has('Already shown') and has('Depth limit') and has('More references omitted'))
  api.nvim_win_set_width(p.win, 26)
  api.nvim_exec_autocmds('WinResized', {})
  for _, line in ipairs(api.nvim_buf_get_lines(p.buf, 0, -1, false)) do
    if line:find('written ') or line:find('printed unavailable') then
      assert(vim.fn.strdisplaywidth(line) <= 26, line)
    end
  end
  on('▾ with_this_child')
  press('<Space>')
  assert(not has('sum_from-next') and children == before and #traces == 1)
  press('D')
  assert(not has('Trace ·') and not has('printed 2') and has('ctx.requires'))
  press('O')
  assert(has('Comparing the selected trial'))
  local origin = { compiler = 'abcd0123456789', mode = 'generated', owner = 'example', item = '1025',
    point = 34, nodes = 5, root = 4, route = 'written', location = loc, claim = 'x < 256',
    context = { { binder = 16, name = 'x', display = 'ℕ' }, { binder = 2, name = 'x', display = 'ℕ' } } }
  press('D')
  origins[1](nil, { report = origin })
  assert(not has('Compiler origin ·'))
  press('O')
  origins[2](nil, { report = origin })
  assert(has('item 1025 · point 34') and has('Compiler binders (2)'))
  assert(has('#16 x : ℕ') < has('#2 x : ℕ'))
  on('Statement span')
  assert(p.links[api.nvim_win_get_cursor(p.win)[1]].uri == loc.uri and checked == 0)
  press('O')
  local block = vim.deepcopy(origin)
  block.location.range['end'] = { line = 4, character = 0 }
  origins[3](nil, { report = block })
  assert(has('Enclosing span · main.rt:1–4'))
  press('O')
  block.expansion = true
  origins[4](nil, { report = block })
  assert(has('Expansion site · main.rt:1–4'))
  press('O')
  origins[5](nil, { note = 'Unsupported producer' })
  assert(has('Unsupported producer') and not has('item 1025') and has('ctx.requires'))
  press('D')
  press('E')
  assert(has('Checking trace') and not has('printed 2'))
  traces[2](nil, { evidence = 'source', note = 'Module missing', items = { printed.items[2] } })
  assert(has('Trace · source candidates only') and has('Module missing') and has('printed unavailable') and not has('printed 0'))
  press('E')
  traces[3]({ message = 'Unavailable\nprinter' })
  assert(has('Trace unavailable') and has('Unavailable printer') and not has('Module missing'))
  press('E')
  press('D')
  press('E')
  traces[4](nil, { status = 'obsolete request' })
  assert(not p.stale and has('Checking trace'))
  press(']g')
  press('[g')
  traces[5](nil, printed)
  assert(not has('printed 2') and not has('Checking trace') and not p.trace)
  press('E')
  traces[6](nil, { status = 'Source changed' })
  assert(p.stale and not p.trace and not has('Checking trace'))
  press('E')
  assert(#traces == 6)
  api.nvim_set_current_win(source)
  vim.cmd.RattleGoals()
  api.nvim_set_current_win(p.win)
  press('E')
  traces[7](nil, printed)
  assert(has('printed 2'))
  api.nvim_exec_autocmds('TextChanged', { buffer = buf })
  assert(p.stale and not has('printed 2') and not p.trace)
  api.nvim_set_current_win(source)
  vim.cmd.RattleGoals()
  api.nvim_set_current_win(p.win)
  press('v')
  assert(checked == 1 and has('Checking crate theorem'))
  pending(nil, { status = 'detached', verified = true, detached = true })
  assert(has('detached') and #api.nvim_buf_get_extmarks(buf, api.nvim_get_namespaces()['sidefang.theorem'], 0, -1, {}) == 0)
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
    return #api.nvim_buf_get_extmarks(buf, api.nvim_get_namespaces()['sidefang.theorem'], 0, -1, {})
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
  local progress = require('sidefang.progress')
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
  vim.cmd.RattleRevisit()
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
  vim.cmd.tabnew()
  local edit = api.nvim_get_current_buf()
  api.nvim_buf_set_name(edit, root .. '/proofs/Unsaved.antt')
  api.nvim_buf_set_lines(edit, 0, -1, false, { 'preserve this unsaved answer' })
  vim.bo[edit].bufhidden = 'wipe'
  local dest = api.nvim_create_buf(true, false)
  api.nvim_buf_set_name(dest, root .. '/proofs/Invariant.antt')
  local destLoc = { uri = vim.uri_from_bufnr(dest), range = loc.range }
  assert(info.visit(api.nvim_get_current_win(), destLoc, 'utf-16'))
  assert(api.nvim_get_current_buf() == dest)
  assert(api.nvim_buf_is_loaded(edit) and vim.bo[edit].modified)
  assert(api.nvim_buf_get_lines(edit, 0, -1, false)[1] == 'preserve this unsaved answer')
  print('Focus ordering, trace evidence, stale branches and scoped verification passed')
end
local ok, why = xpcall(run, debug.traceback)
if not ok then print(why); vim.cmd('cquit!') end
vim.cmd('qa!')
