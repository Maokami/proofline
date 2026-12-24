local api = vim.api
local panels = {}
local focus = require('sidefang.focus')
local holes = require('sidefang.holes')
local M = {}
local ns = api.nvim_create_namespace('SidefangInfo')

function M.panel()
  local panel = panels[api.nvim_get_current_tabpage()]
  if panel and focus.owned(panel) then return panel end
end

function M.refresh_evidence(client, revision)
  for _, panel in pairs(panels) do
    local result = panel.result
    if not panel.stale and focus.owned(panel) and result and result.origin
      and result.origin.client == client and result.revision then
      if revision and result.revision < revision then
        panel.stale = true
        result.attempt, result.verification, result.receipt = nil, nil, nil
      end
      panel.redraw()
    end
  end
end

local function difference(panel, base, selected)
  local result = panel.result
  local cached = result.diffs or {}
  result.diffs = cached
  cached[base] = cached[base] or {}
  if cached[base][selected] then return cached[base][selected] end
  local entry = {}
  cached[base][selected] = entry
  local origin = result.origin
  local function terms(g) return { owner = result.owner, given = g.given, facts = g.facts } end
  local sent = origin.client:request('proofline/compare', { base = terms(base), selected = terms(selected) },
    function(err, difference)
      entry.error, entry.diff = err and err.message, difference
      if focus.owned(panel) and panel.result == result and panel.base == base
        and panel.goals[panel.selected] == selected then panel.redraw() end
    end, origin.buf)
  if not sent then entry.error = 'Could not compare goals' end
  return entry
end

local function draw(panel, rows, diagnostics, native, result)
  if panel and not focus.owned(panel) then return end
  local lines, links, marks, actions, headings = {}, {}, {}, {}, {}
  local function add(text, item, hl, stop)
    lines[#lines + 1] = text
    links[#lines] = item
    if hl then marks[#marks + 1] = { #lines - 1, hl, stop or #text } end
    return #lines
  end
  local current
  for _, item in ipairs(rows) do
    if item.current then current = item end
  end
  if panel then panel.branches = {} end
  if panel and panel.result ~= result then
    panel.result, panel.base, panel.trace, panel.stale = result, nil, nil, false
    if result and result.selectedStep and result.selectedStep.count == 0 and not result.answer then
      panel.selected = 0
    end
  end
  if result then
    panel.baseLines = {}
    local mode = panel.remaining and 'remaining goals' or 'generated goals'
    local count = #result.goals > 0 and (' (%d)'):format(#result.goals) or ''
    local snapshot = result.proofState and result.revision and ('  ·  snapshot %d'):format(result.revision) or ''
    add('Rattle  ·  ' .. mode .. count .. (result.reused and '  ·  reused' or '') .. snapshot, nil, 'Title')
    for _, line in ipairs(vim.split(result.status, '\n', { plain = true })) do add(line, nil, 'Comment') end
    focus.header(panel, result, add)
    local receipt = result.origin and not panel.stale
      and require('sidefang.progress').receipt(result.origin.client, result.revision)
    if result.verification and not panel.stale and (not result.receipt or result.receipt == receipt) then
      add(result.verification, nil, 'DiagnosticInfo')
    elseif receipt then
      add('Crate theorem current · under dependency contracts', nil, 'SidefangTheorem')
    end
    if result.owner then
      add(result.owner .. (result.answer and ('  ·  ' .. result.answer) or ''), nil, 'Function')
    end
    local step = result.selectedStep
    if step then
      local state, color = require('sidefang.progress').describe(step)
      add(('  %s  ·  %s  ·  %s'):format(step.kind, step.label, state), nil, color)
      if #result.goals > 0 and step.count == 0 and not result.answer then
        add('  Other goals on this line or without a line', nil, 'Comment')
      end
    end
    if (result.unlocated or 0) > 0 then
      add(('  ! %d without a source line in this function'):format(result.unlocated), nil, 'DiagnosticWarn')
    end
    local chosen, index, count = holes.selected(result)
    local function showIssue(issue)
      local hole = issue.diagnostic.code == 'hole'
      add(('  ↗ %s:%d  ·  %s'):format(issue.file, issue.range.start.line + 1,
        hole and 'AnTT hole' or 'Compiler diagnostic'), issue, 'DiagnosticError')
      if chosen and hole and chosen ~= issue then return end
      for _, line in ipairs(vim.split(issue.diagnostic.message, '\n', { plain = true })) do
        local target = line:match('^this hole needs `(.*)`$')
        add(target and ('  ⊢ ' .. target) or ('    ' .. line), issue, target and 'Special' or 'Normal')
      end
    end
    if chosen then
      add(('Hole %d / %d  ·  [h previous  ]h next'):format(index, count), nil, 'Statement')
      showIssue(chosen)
    end
    for _, issue in ipairs(result.issues or {}) do
      if issue ~= chosen then showIssue(issue) end
    end
    local goals = vim.list_slice(result.goals)
    local preferred = result.preferred or (not step and current and current.label)
    for i, g in ipairs(goals) do
      if g.name == preferred then
        table.insert(goals, 1, table.remove(goals, i))
        break
      end
    end
    if panel.target and result.origin then
      for i, g in ipairs(goals) do
        if vim.deep_equal(g.observation, panel.target) then panel.selected = i end
      end
      panel.target = nil
    end
    if panel.selected > #goals and #goals > 0 then panel.selected = 1 end
    local width = math.max(20, api.nvim_win_get_width(panel.win) - 5)
    local function toggle(key)
      panel.expanded[key] = not panel.expanded[key]
    end
    local function term(value)
      local long = vim.fn.strdisplaywidth(value) > width
      local expanded = panel.expanded[value]
      local prefix = long and (expanded and '  ▾ ' or '  ▸ ') or '    '
      local text = value
      if long and not expanded then
        text = vim.fn.strcharpart(value, 0, width - 1)
        while vim.fn.strdisplaywidth(text) >= width do
          text = vim.fn.strcharpart(text, 0, vim.fn.strchars(text) - 1)
        end
        text = text .. '…'
      end
      add(prefix .. text, nil, 'Type', #prefix + (text:find(' : ', 1, true) or 1) - 1)
      if long then actions[#lines] = function() toggle(value) end end
    end
    local function compare(base, g)
      add('  Base · ' .. base.name, nil, 'DiffDelete')
      add('  ⊢ ' .. base.claim, nil, 'Special')
      panel.baseLines[#lines] = true
      add('  Selected · ' .. g.name, nil, 'DiffAdd')
      add('  ⊢ ' .. g.claim, nil, 'Special')
      for _, hint in ipairs(g.hints or {}) do add('  ! ' .. hint, nil, 'DiagnosticWarn') end
      local entry = difference(panel, base, g)
      if not entry.diff then return add(entry.error or 'Comparing…', nil, 'Comment') end
      local function group(label, key)
        local parts = entry.diff[key]
        local left, right, common = parts.removed, parts.added, parts.common
        add(label .. ' · exact text', nil, 'Statement')
        local function side(title, values, hl)
          if #values == 0 then return end
          add(('  %s (%d)'):format(title, #values), nil, hl)
          for _, value in ipairs(values) do
            term(value)
            if values == left then panel.baseLines[#lines] = true end
          end
        end
        side('− Base only', left, 'DiffDelete')
        side('+ Selected only', right, 'DiffAdd')
        if #common == 0 then return add('  Common (0)', nil, 'Comment') end
        local id = 'common:' .. key
        add((panel.expanded[id] and '▾ ' or '▸ ') .. ('Common (%d)'):format(#common), nil, 'Comment')
        actions[#lines] = function() toggle(id) end
        if panel.expanded[id] then
          for _, value in ipairs(common) do term(value) end
        end
      end
      group('Given', 'given')
      group('Assumptions', 'facts')
    end
    local function goal(g)
      add('  ⊢ ' .. g.claim, nil, 'Special')
      if g.source then
        local pos = g.source.anchor or g.source.range.start
        local origin = g.step and ('step ' .. g.step .. '  ·  column ' .. (pos.character + 1)) or 'line only'
        if g.observation and vim.env.SIDEFANG_ORIGIN_BUILD and vim.env.SIDEFANG_CHECKER_BUILD then
          origin = origin .. '  ·  O origin'
        end
        add(('  ↗ %s:%d  ·  %s'):format(vim.fs.basename(vim.uri_to_fname(g.source.uri)), pos.line + 1, origin),
          { uri = g.source.uri, range = { start = pos, ['end'] = pos } }, 'Underlined')
      end
      if g.proof then
        add(('  ↗ %s:%d  ·  D source · E trace'):format(vim.fs.basename(vim.uri_to_fname(g.proof.uri)),
          g.proof.range.start.line + 1), g.proof, 'Underlined')
      end
      local focused = focus.render(panel, g, width, add)
      for _, hint in ipairs(g.hints or {}) do add('  ! ' .. hint, nil, 'DiagnosticWarn') end
      if #g.given > 0 then
        add((panel.expanded.given and '▾ ' or '▸ ') .. ('Given (%d)'):format(#g.given), nil, 'Statement')
        actions[#lines] = function() toggle('given') end
        if panel.expanded.given then
          for _, value in ipairs(g.given) do term(value) end
        end
      end
      local all = panel.expanded.facts or #g.facts <= 3
      local marker = #g.facts <= 3 and '  ' or (all and '▾ ' or '▸ ')
      add(marker .. ('Assumptions (%d)'):format(#g.facts)
        .. (all and '' or focused and '  ·  expand' or '  ·  preview'), nil, 'Statement')
      if #g.facts > 3 then actions[#lines] = function() toggle('facts') end end
      for i, fact in ipairs(g.facts) do
        if all or not focused and (i > #g.facts - 2 or fact:match('^requires :')) then term(fact) end
      end
    end
    panel.goals = goals
    if panel.trace and (panel.stale or panel.base or panel.trace.goal ~= goals[panel.selected]) then
      panel.trace = nil
    end
    if result.origin and not panel.stale then require('sidefang.workbench').follow(panel, goals[panel.selected]) end
    if panel.base then add('Base: ' .. panel.base.name .. '  ·  d clear', nil, 'Comment') end
    for i, g in ipairs(goals) do
      local selected = panel.selected == i
      add((selected and '▾ ' or '▸ ') .. 'Goal ' .. g.name .. (selected and focus.ordinal(result, g) or '')
        .. (g.line == 0 and (g.missingSource and '  ·  no source' or '  ·  no line') or ''), nil, selected and 'Title' or 'Identifier')
      headings[i] = #lines
      actions[#lines] = function() panel.selected = selected and 0 or i end
      if selected then
        if panel.base and panel.base ~= g then compare(panel.base, g) else goal(g) end
      end
    end
    if result.origin then
      add('')
      local narrow = width < 43
      local keys = narrow and 'd diff · D deps · t list · v check' or '[d] Diff  [D] Dependencies  [t] Timeline  [v] Verify'
      add(keys, nil, 'Comment')
    end
    add('')
  end
  add(native and 'AnTT  ·  checker diagnostics' or 'Sidefang  ·  inferred links', nil, 'Title')
  for _, d in ipairs(diagnostics) do
    if d.source ~= 'Rattle theorem' or not (result and result.issues) then
      add('! ' .. (d.source or 'Diagnostic'), nil, 'DiagnosticWarn')
      for _, line in ipairs(vim.split(d.message, '\n', { plain = true })) do add('  ' .. line) end
    end
  end
  if native then
    if #diagnostics == 0 then add('No checker diagnostic on this line') end
  elseif #rows == 0 then add('No linked declaration here') end
  if current then
    add('')
    add('▶ ' .. current.label, current, 'Function')
    if current.hint ~= '' then add('  ' .. current.hint, current) end
  end
  local group
  for _, item in ipairs(rows) do
    if group ~= item.kind then
      group = item.kind
      add('')
      add(group:upper(), nil, 'Statement')
    end
    local label = item.kind == 'contract' and item.snippet or item.label
    add(('  %s  ·  %s:%d'):format(label, vim.fs.basename(vim.uri_to_fname(item.uri)), item.range.start.line + 1), item, 'Identifier', #label + 2)
    if item.hint ~= '' and not item.current then add('    ' .. item.hint, item) end
  end
  if not panel then
    vim.lsp.util.open_floating_preview(lines, 'markdown', { border = 'rounded', max_width = 86, max_height = 24 })
    return
  end
  panel.links, panel.actions, panel.headings = links, actions, headings
  panel.redraw = function() draw(panel, rows, diagnostics, native, result) end
  vim.bo[panel.buf].modifiable = true
  api.nvim_buf_set_lines(panel.buf, 0, -1, false, lines)
  vim.bo[panel.buf].modifiable = false
  api.nvim_buf_clear_namespace(panel.buf, ns, 0, -1)
  for _, m in ipairs(marks) do
    api.nvim_buf_set_extmark(panel.buf, ns, m[1], 0, { hl_group = m[2], end_col = m[3] })
  end
  if api.nvim_get_current_win() ~= panel.win then api.nvim_win_set_cursor(panel.win, { 1, 0 }) end
end

local function clear_progress(panel)
  if panel and panel.progress_buf then
    require('sidefang.progress').clear(panel.progress_buf)
    panel.progress_buf = nil
  end
end

local function ask(panel, win)
  win = win or api.nvim_get_current_win()
  if not api.nvim_win_is_valid(win) or (panel and panel.win == win) then return end
  local source = api.nvim_win_get_buf(win)
  local cursor = api.nvim_win_get_cursor(win)
  local client = vim.lsp.get_clients({ bufnr = source, name = 'rattle_lsp' })[1]
  local native = vim.lsp.get_clients({ bufnr = source, name = 'antt' })[1]
  local trial = panel and panel.remaining ~= nil and client and api.nvim_buf_get_commands(source, {}).RattleGoals
  if panel and (not trial or panel.progress_buf ~= source) then clear_progress(panel) end
  if native then
    if panel then panel.source = win end
    draw(panel, {}, vim.diagnostic.get(source, { lnum = cursor[1] - 1 }), true)
    return
  end
  if not client then
    if panel then draw(panel, {}, {}) end
    return
  end
  local params = vim.lsp.util.make_position_params(win, client.offset_encoding)
  local tick = api.nvim_buf_get_changedtick(source)
  local serial
  if panel then
    panel.serial = panel.serial + 1
    serial = panel.serial
  end
  local function render(rows, result)
    if panel and (not focus.owned(panel) or panel.serial ~= serial or panel.pinned) then return end
    if not api.nvim_win_is_valid(win) or api.nvim_win_get_buf(win) ~= source
      or api.nvim_buf_get_changedtick(source) ~= tick or not vim.deep_equal(api.nvim_win_get_cursor(win), cursor) then return end
    if api.nvim_get_current_win() ~= win and (not panel or api.nvim_get_current_win() ~= panel.win) then return end
    if panel then panel.source, panel.encoding = win, client.offset_encoding end
    draw(panel, rows, vim.diagnostic.get(source, { lnum = params.position.line }), false, result)
  end
  local rows, result = {}, nil
  client:request('proofline/info', params, function(err, items)
    if err then return vim.notify(err.message, vim.log.levels.ERROR) end
    rows = items
    render(rows, result)
  end, source)
  if not trial then return end
  local paired = panel.paired
  if paired and paired.win == win and not panel.stale and vim.deep_equal(paired.cursor, cursor) then
    panel.target = paired.observation
  end
  panel.paired = nil
  local key = table.concat({ client.id, source, tick, cursor[1], cursor[2], tostring(panel.remaining) }, ':')
  if panel.key ~= key then
    panel.key, panel.selected, panel.expanded = key, 1, {}
  end
  result = { status = 'Checking line ' .. cursor[1] .. '…', goals = {} }
  render(rows, result)
  local finish_progress = function() end
  if vim.bo[source].filetype == 'rattle' then
    panel.progress_buf = source
    finish_progress = require('sidefang.progress').start(source, cursor[1], panel.remaining, params)
  end
  local function finish(err, reply)
    if not err and not require('sidefang.progress').observe(client, reply) then
      err = { message = 'Sources changed, refresh goals' }
    end
    finish_progress(err, reply)
    result = err and { status = err.message, goals = {} } or reply
    result.origin = { client = client, buf = source, tick = tick, params = params }
    render(rows, result)
  end
  local request = vim.tbl_extend('force', params, { remaining = panel.remaining, panel = panel.win })
  if not client:request('proofline/goals', request, finish) then
    finish({ message = 'Could not request Rattle goals' })
  end
end

local function pin(panel)
  if not panel then return vim.notify('Open :RattleInfo first') end
  panel.pinned = not panel.pinned
  vim.wo[panel.win].winbar = panel.pinned and ' Sidefang · pinned   p resume   ? help' or ' Sidefang · live   ? help'
  if not panel.pinned then
    if panel.source and api.nvim_win_is_valid(panel.source) then api.nvim_set_current_win(panel.source) end
    ask(panel)
  end
end

function M.visit(origin, target, encoding)
  local win = origin
  for _, w in ipairs(api.nvim_tabpage_list_wins(0)) do
    if api.nvim_win_get_config(w).relative == '' and vim.uri_from_bufnr(api.nvim_win_get_buf(w)) == target.uri then
      win = w
      break
    end
  end
  api.nvim_set_current_win(win)
  -- Unloading the source can discard edits and changes the input revision.
  if vim.uri_from_bufnr(0) ~= target.uri
    and ((not vim.o.hidden and vim.bo.bufhidden == '') or vim.bo.bufhidden:match('^[udw]')) then
    vim.cmd.split()
  end
  return vim.lsp.util.show_document(target, encoding, { focus = true })
end

local function open(remaining)
  local tab = api.nvim_get_current_tabpage()
  local old = M.panel()
  if old then
    if remaining == nil then return api.nvim_win_close(old.win, true) end
    if old.remaining ~= remaining then clear_progress(old) end
    old.remaining = remaining
    if old.pinned then
      old.source = api.nvim_get_current_win()
      pin(old)
    else
      ask(old)
    end
    return
  end
  local buf = api.nvim_create_buf(false, true)
  local win = api.nvim_open_win(buf, false, { split = 'right', width = math.min(64, math.floor(vim.o.columns * 0.42)) })
  local panel = { buf = buf, win = win, source = api.nvim_get_current_win(), serial = 0, links = {}, remaining = remaining }
  panels[tab] = panel
  vim.bo[buf].bufhidden = 'wipe'
  vim.bo[buf].filetype = 'sidefang'
  vim.bo[buf].swapfile = false
  vim.bo[buf].modifiable = false
  vim.wo[win].wrap = true
  vim.wo[win].linebreak = true
  vim.wo[win].breakindent = true
  vim.wo[win].signcolumn = 'no'
  vim.wo[win].number = false
  vim.wo[win].relativenumber = false
  vim.wo[win].winbar = ' Sidefang · live   ? help'
  local function forget()
    if panels[tab] ~= panel then return end
    panels[tab] = nil
    clear_progress(panel)
  end
  api.nvim_create_autocmd('WinClosed', { pattern = tostring(win), once = true, callback = forget })
  api.nvim_create_autocmd('BufWipeout', { buffer = buf, once = true, callback = forget })
  local bind = require('sidefang.keys').panel(buf)
  local function map(key, action)
    bind(key, function()
      if api.nvim_get_current_win() == win and focus.owned(panel) then action() end
    end)
  end
  map('q', function() api.nvim_win_close(win, true) end)
  map('p', function() pin(panel) end)
  map('<Tab>', function()
    if api.nvim_win_is_valid(panel.source) then api.nvim_set_current_win(panel.source) end
  end)
  require('sidefang.explore').attach(panel, map)
  map('E', function() focus.inspect(panel, 'trace') end)
  map('O', function() focus.inspect(panel, 'origin') end)
  map('v', function() focus.verify(panel) end)
  map(']h', function() holes.jump(panel, 1) end)
  map('[h', function() holes.jump(panel, -1) end)
  map('d', function()
    if not panel.result or #panel.goals < 2 then return end
    if panel.base then
      panel.base = nil
    elseif panel.selected > 0 then
      panel.base = panel.goals[panel.selected]
      panel.selected = panel.selected % #panel.goals + 1
    else
      return
    end
    panel.redraw()
    api.nvim_win_set_cursor(win, { panel.headings[panel.selected] or 1, 0 })
  end)
  for key, delta in pairs({ [']g'] = 1, ['[g'] = -1 }) do
    map(key, function()
      if not panel.headings or #panel.headings == 0 then return end
      local line, index = api.nvim_win_get_cursor(win)[1], 0
      for i, heading in ipairs(panel.headings) do
        if heading <= line then index = i end
      end
      panel.selected = index == 0 and (delta > 0 and 1 or #panel.headings)
        or (index + delta - 1) % #panel.headings + 1
      panel.redraw()
      api.nvim_win_set_cursor(win, { panel.headings[panel.selected], 0 })
    end)
  end
  map('<CR>', function()
    local line = api.nvim_win_get_cursor(win)[1]
    local action = panel.actions and panel.actions[line]
    if action then
      local selected = panel.selected
      action()
      panel.redraw()
      if selected ~= panel.selected and panel.selected ~= 0 then line = panel.headings[panel.selected] end
      api.nvim_win_set_cursor(win, { line, 0 })
      return
    end
    if panel.stale then return vim.notify('Sidefang · stale view, refresh before jumping') end
    local target = panel.links[line]
    if not target or not api.nvim_win_is_valid(panel.source) then return end
    if target.diagnostic and target.diagnostic.code == 'hole' then return holes.jump(panel, 0) end
    M.visit(panel.source, target, panel.encoding)
  end)
  ask(panel)
end

function M.attach(buf)
  if vim.bo[buf].filetype == 'rattle' or (vim.bo[buf].filetype == 'antt'
      and api.nvim_buf_get_name(buf):find('/proofs/', 1, true)
      and #vim.lsp.get_clients({ bufnr = buf, name = 'antt' }) == 0) then
    if vim.bo[buf].filetype == 'antt' then
      api.nvim_buf_create_user_command(buf, 'RattleTry', function(opts)
        require('sidefang.try').run(buf, opts)
      end, { force = true, bang = true, nargs = '*' })
      api.nvim_buf_create_user_command(buf, 'RattleSuggest', function()
        require('sidefang.try').run(buf, { suggest = true })
      end, { force = true })
    end
    api.nvim_buf_create_user_command(buf, 'RattleRevisit', function()
      require('sidefang.revisit').choose(buf)
    end, { force = true })
    api.nvim_buf_create_user_command(buf, 'RattleWorkbench', function()
      require('sidefang.workbench').open()
    end, { force = true })
    api.nvim_buf_create_user_command(buf, 'RattleGoals', function(opts) open(opts.bang) end, { force = true, bang = true })
    for name, delta in pairs({ RattleNextHole = 1, RattlePrevHole = -1 }) do
      api.nvim_buf_create_user_command(buf, name, function() holes.jump(M.panel(), delta) end, { force = true })
    end
  end
  api.nvim_buf_create_user_command(buf, 'RattleFocus', function()
    if not M.panel() then open() end
    api.nvim_set_current_win(M.panel().win)
  end, { force = true })
  local cmds = { RattleInfo = function() open() end, RattlePeek = function() ask(nil) end,
    RattlePin = function() pin(M.panel()) end }
  for cmd, fn in pairs(cmds) do api.nvim_buf_create_user_command(buf, cmd, fn, { force = true }) end
end

api.nvim_create_autocmd({ 'CursorMoved', 'BufEnter', 'LspAttach', 'DiagnosticChanged', 'TextChanged', 'InsertLeave' }, {
  group = api.nvim_create_augroup('SidefangInfo', { clear = true }),
  callback = function(event)
    local panel = M.panel()
    if not panel or panel.pinned or event.buf == panel.buf or event.buf ~= api.nvim_get_current_buf() then return end
    -- Only shorten a pure cursor burst inside the completed trial's function.
    -- A trailing CursorMoved must not accelerate a pending edit or diagnostic.
    local result = panel.result
    local origin = result and result.origin
    local row = api.nvim_win_get_cursor(0)[1] - 1
    local fast = event.event == 'CursorMoved' and panel.slowSerial ~= panel.serial
      and not panel.stale and origin and origin.buf == event.buf and origin.tick == api.nvim_buf_get_changedtick(event.buf)
      and result.timeline and result.scope and not result.answer
      and result.scope.start.line <= row and row <= result.scope['end'].line
    panel.serial = panel.serial + 1
    local serial, source = panel.serial, api.nvim_get_current_win()
    if not fast then panel.slowSerial = serial end
    vim.defer_fn(function()
      if panel.serial ~= serial or panel.pinned or M.panel() ~= panel then return end
      if not api.nvim_win_is_valid(source) or api.nvim_win_get_buf(source) ~= event.buf then return end
      ask(panel, source)
    end, fast and 35 or 120)
  end,
})
api.nvim_create_autocmd({ 'WinResized', 'VimResized' }, {
  group = 'SidefangInfo', callback = function()
    local panel = M.panel()
    if panel and panel.redraw then panel.redraw() end
  end,
})

api.nvim_create_autocmd({ 'TextChanged', 'TextChangedI', 'TextChangedP', 'BufFilePost', 'LspDetach', 'BufWritePost' }, {
  group = 'SidefangInfo', callback = function(event)
    local buf = event.buf
    if not api.nvim_buf_is_valid(buf) then return end
    local name = vim.fs.basename(api.nvim_buf_get_name(buf))
    local build = name == 'BUILD' or name == 'BUILD.bazel'
    for _, panel in pairs(panels) do
      local result = panel.result
      local origin = result and result.origin
      if origin and not panel.stale and (build or buf == origin.buf
          or origin.client.attached_buffers and origin.client.attached_buffers[buf])
        and focus.owned(panel) then
        panel.stale = true
        panel.redraw()
      end
    end
  end,
})
return M
