local api = vim.api
local panels = {}
local M = {}

local function draw(panel, rows, diagnostics, native)
  local lines, links = { native and 'AnTT  ·  checker diagnostics' or 'Proofline  ·  inferred links' }, {}
  local function add(text, item)
    lines[#lines + 1] = text
    links[#lines] = item
  end
  for _, d in ipairs(diagnostics) do
    add('! ' .. (d.source or 'Diagnostic'))
    for _, line in ipairs(vim.split(d.message, '\n', { plain = true })) do add('  ' .. line) end
  end
  if native then
    if #diagnostics == 0 then add('No checker diagnostic on this line') end
  elseif #rows == 0 then add('No linked declaration here') end
  local current
  for _, item in ipairs(rows) do
    if item.current then current = item end
  end
  if current then
    add('')
    add('▶ ' .. current.label, current)
    if current.hint ~= '' then add('  ' .. current.hint, current) end
  end
  local group
  for _, item in ipairs(rows) do
    if group ~= item.kind then
      group = item.kind
      add('')
      add(group:upper())
    end
    local label = item.kind == 'contract' and item.snippet or item.label
    add(('  %s  ·  %s:%d'):format(label, vim.fs.basename(vim.uri_to_fname(item.uri)), item.range.start.line + 1), item)
    if item.hint ~= '' and not item.current then add('    ' .. item.hint, item) end
  end
  if not panel then
    vim.lsp.util.open_floating_preview(lines, 'markdown', { border = 'rounded', max_width = 86, max_height = 24 })
    return
  end
  panel.links = links
  vim.bo[panel.buf].modifiable = true
  api.nvim_buf_set_lines(panel.buf, 0, -1, false, lines)
  vim.bo[panel.buf].modifiable = false
  if api.nvim_get_current_win() ~= panel.win then api.nvim_win_set_cursor(panel.win, { 1, 0 }) end
end

local function ask(panel, win)
  win = win or api.nvim_get_current_win()
  if not api.nvim_win_is_valid(win) or (panel and panel.win == win) then return end
  local source = api.nvim_win_get_buf(win)
  local cursor = api.nvim_win_get_cursor(win)
  local client = vim.lsp.get_clients({ bufnr = source, name = 'rattle_lsp' })[1]
  local native = vim.lsp.get_clients({ bufnr = source, name = 'antt' })[1]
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
  client:request('proofline/info', params, function(err, rows)
    if panel and (not api.nvim_win_is_valid(panel.win) or panel.serial ~= serial or panel.pinned) then return end
    if not api.nvim_win_is_valid(win) or api.nvim_win_get_buf(win) ~= source
      or api.nvim_buf_get_changedtick(source) ~= tick or not vim.deep_equal(api.nvim_win_get_cursor(win), cursor) then return end
    if api.nvim_get_current_win() ~= win and (not panel or api.nvim_get_current_win() ~= panel.win) then return end
    if err then return vim.notify(err.message, vim.log.levels.ERROR) end
    if panel then panel.source, panel.encoding = win, client.offset_encoding end
    draw(panel, rows, vim.diagnostic.get(source, { lnum = params.position.line }))
  end, source)
end

local function pin(panel)
  if not panel then return vim.notify('Open :RattleInfo first') end
  panel.pinned = not panel.pinned
  vim.wo[panel.win].winbar = panel.pinned and ' Proofline · pinned   p resume' or ' Proofline · live   p pin   <CR> jump   q close'
  if not panel.pinned then
    if panel.source and api.nvim_win_is_valid(panel.source) then api.nvim_set_current_win(panel.source) end
    ask(panel)
  end
end

local function toggle()
  local tab = api.nvim_get_current_tabpage()
  local old = panels[tab]
  if old then return api.nvim_win_close(old.win, true) end
  local buf = api.nvim_create_buf(false, true)
  local win = api.nvim_open_win(buf, false, { split = 'right', width = math.min(64, math.floor(vim.o.columns * 0.42)) })
  local panel = { buf = buf, win = win, serial = 0, links = {} }
  panels[tab] = panel
  vim.bo[buf].bufhidden = 'wipe'
  vim.bo[buf].filetype = 'proofline'
  vim.bo[buf].swapfile = false
  vim.bo[buf].modifiable = false
  vim.wo[win].wrap = true
  vim.wo[win].number = false
  vim.wo[win].relativenumber = false
  vim.wo[win].winbar = ' Proofline · live   p pin   <CR> jump   q close'
  api.nvim_create_autocmd('WinClosed', { pattern = tostring(win), once = true, callback = function() panels[tab] = nil end })
  vim.keymap.set('n', 'q', function() api.nvim_win_close(win, true) end, { buffer = buf })
  vim.keymap.set('n', 'p', function() pin(panel) end, { buffer = buf })
  vim.keymap.set('n', '<CR>', function()
    local target = panel.links[api.nvim_win_get_cursor(win)[1]]
    if not target or not api.nvim_win_is_valid(panel.source) then return end
    api.nvim_set_current_win(panel.source)
    vim.lsp.util.show_document(target, panel.encoding, { focus = true })
  end, { buffer = buf })
  ask(panel)
end

function M.attach(buf)
  local cmds = { RattleInfo = toggle, RattlePeek = function() ask(nil) end,
    RattlePin = function() pin(panels[api.nvim_get_current_tabpage()]) end }
  for cmd, fn in pairs(cmds) do api.nvim_buf_create_user_command(buf, cmd, fn, { force = true }) end
end

api.nvim_create_autocmd({ 'CursorMoved', 'BufEnter', 'DiagnosticChanged', 'TextChanged', 'InsertLeave' }, {
  group = api.nvim_create_augroup('ProoflineInfo', { clear = true }),
  callback = function(event)
    local panel = panels[api.nvim_get_current_tabpage()]
    if not panel or panel.pinned or event.buf == panel.buf or event.buf ~= api.nvim_get_current_buf() then return end
    panel.serial = panel.serial + 1
    local serial, source = panel.serial, api.nvim_get_current_win()
    vim.defer_fn(function()
      if panel.serial ~= serial or panel.pinned or panels[api.nvim_get_current_tabpage()] ~= panel then return end
      if not api.nvim_win_is_valid(source) or api.nvim_win_get_buf(source) ~= event.buf then return end
      ask(panel, source)
    end, 120)
  end,
})
return M
