local api = vim.api
local info = require('proofline.info')
local active = {}
local M = {}

local function owned(tab, win, buf)
  return win and api.nvim_win_is_valid(win) and api.nvim_win_get_tabpage(win) == tab
    and api.nvim_win_get_buf(win) == buf
end

local function close(tab, state)
  active[tab] = nil
  if owned(tab, state.win, state.buf) and api.nvim_win_is_valid(state.origin)
    and api.nvim_win_get_tabpage(state.origin) == tab then
    local opts = vim.bo[state.buf]
    if not opts.modified or opts.bufhidden == '' or opts.bufhidden == 'hide' then
      if api.nvim_get_current_win() == state.win then api.nvim_set_current_win(state.origin) end
      api.nvim_win_hide(state.win)
    end
  end
  local panel = state.panel
  if panel and not panel.pinned and owned(tab, panel.win, panel.buf) then
    api.nvim_win_close(panel.win, false)
  end
end

local function locate(buf, target, encoding)
  local pos = target.anchor or target.range.start
  local line = api.nvim_buf_get_lines(buf, pos.line, pos.line + 1, true)[1]
  return { pos.line + 1, vim.str_byteindex(line, encoding, pos.character, true) }
end

function M.follow(panel, goal)
  if panel.pinned or not goal or not goal.observation then return end
  local tab = api.nvim_win_get_tabpage(panel.win)
  local state = active[tab]
  if not state or not owned(tab, state.win, state.buf) or not owned(tab, state.origin, state.original)
    or panel.source ~= state.origin and panel.source ~= state.win then return end
  local win = panel.source == state.origin and state.win or state.origin
  if api.nvim_get_current_win() == win then return end
  local buf = api.nvim_win_get_buf(win)
  local target = vim.bo[buf].filetype == 'rattle' and goal.source or goal.proof
  if not target or vim.uri_from_bufnr(buf) ~= target.uri then return end
  local ok, pos = pcall(locate, buf, target, panel.encoding)
  if not ok then return end
  if not vim.deep_equal(api.nvim_win_get_cursor(win), pos) then api.nvim_win_set_cursor(win, pos) end
  -- A single call may have both a precondition and a termination obligation.
  panel.paired = { win = win, cursor = pos, observation = goal.observation }
end

local function layout(tab, state, target, split, encoding, generated)
  local buf, cursor
  if target then
    buf = vim.uri_to_bufnr(target.uri)
    if not api.nvim_buf_is_loaded(buf) and vim.fn.filereadable(vim.uri_to_fname(target.uri)) == 0 then
      error('Paired file is unavailable', 0)
    end
    vim.fn.bufload(buf)
    cursor = locate(buf, target, encoding)
  end

  local existing = info.panel()
  if existing and existing.pinned then
    vim.notify('Proofline · keeping the pinned Infoview')
  else
    if existing and existing.remaining and not generated then vim.cmd('RattleGoals!') else vim.cmd.RattleGoals() end
    if not existing then state.panel = info.panel() end
  end

  if not target then return end
  local win
  for _, candidate in ipairs(api.nvim_tabpage_list_wins(tab)) do
    if api.nvim_win_get_buf(candidate) == buf and api.nvim_win_get_config(candidate).relative == '' then
      win = candidate
      break
    end
  end
  if not win then
    vim.bo[buf].buflisted = true
    win = api.nvim_open_win(buf, false, { win = state.origin, split = split })
    state.win, state.buf = win, buf
    vim.wo[win].linebreak = true
    vim.wo[win].breakindent = true
    vim.wo[win].cursorline = true
  end
  api.nvim_win_set_cursor(win, cursor)
  api.nvim_win_call(win, function() vim.cmd('normal! zv') end)
  return win
end

function M.open()
  local tab, origin = api.nvim_get_current_tabpage(), api.nvim_get_current_win()
  local old = active[tab]
  if old then
    local manual = (old.win or old.panel) and not owned(tab, old.win, old.buf)
      and not (old.panel and owned(tab, old.panel.win, old.panel.buf))
    close(tab, old)
    if not manual then return end
  end
  local buf = api.nvim_get_current_buf()
  local client = vim.lsp.get_clients({ bufnr = buf, name = 'rattle_lsp' })[1]
  if not client then return vim.notify('Proofline · waiting for the language server') end
  local from_source = vim.bo[buf].filetype == 'rattle'
  local cursor, tick = api.nvim_win_get_cursor(origin), api.nvim_buf_get_changedtick(buf)
  local params = vim.lsp.util.make_position_params(origin, client.offset_encoding)
  local state = { origin = origin, original = buf }
  active[tab] = state
  local function current(keep_layout)
    if active[tab] ~= state then return false end
    if api.nvim_get_current_tabpage() ~= tab or api.nvim_get_current_win() ~= origin
      or api.nvim_get_current_buf() ~= buf or api.nvim_buf_get_changedtick(buf) ~= tick
      or vim.uri_from_bufnr(buf) ~= params.textDocument.uri
      or #vim.lsp.get_clients({ bufnr = buf, name = 'rattle_lsp', id = client.id }) == 0
      or not vim.deep_equal(api.nvim_win_get_cursor(origin), cursor) then
      if not keep_layout then active[tab] = nil end
      return false
    end
    return true
  end
  local pending = true
  vim.defer_fn(function()
    if pending and current() then vim.notify('Proofline · finding the matching proof…') end
  end, 500)
  local function show(pair)
    if not current() then return end
    if not pair then active[tab] = nil; return end
    local target = pair[from_source and 'proof' or 'source']
    local ok, win = pcall(layout, tab, state, target, from_source and 'below' or 'above',
      client.offset_encoding, pair.missing or pair.goalsOnly)
    if not ok then
      close(tab, state)
      vim.notify('Proofline · ' .. tostring(win), vim.log.levels.WARN)
      return
    end
    local panel = info.panel()
    if from_source and pair.label and panel and not panel.pinned then
      panel.target = pair.observation
    end
    if pair.draft and win then
      require('proofline.scaffold').preview(pair, win, client, params, function() return current(true) end)
    elseif pair.status then
      vim.notify('Proofline · ' .. pair.status)
    end
    if not win and not state.panel then active[tab] = nil end
  end
  local function choose(item)
    if not item then return show(nil) end
    if not current() then return end
    -- The proof buffer may have changed while the picker was open.
    local sent = client:request('proofline/pair', params, function(err, latest)
      if not current() then return end
      if not err and type(latest) == 'table' then
        for _, pair in ipairs(latest.pairs or { latest }) do
          if pair.observation and vim.deep_equal(pair, item) then return show(pair) end
        end
      end
      active[tab] = nil
      vim.notify('Proofline · selection changed, reopen Workbench')
    end)
    if not sent then
      active[tab] = nil
      vim.notify('Proofline · could not recheck the selection')
    end
  end
  -- Omit bufnr so Neovim flushes pending edits in the proof buffers too.
  local sent = client:request('proofline/pair', params, function(err, pair)
    pending = false
    if not current() then return end
    if type(pair) ~= 'table' then pair = {} end
    if not err and pair.pairs and #pair.pairs > 1 then
      return vim.ui.select(pair.pairs, {
        prompt = pair.status, format_item = function(item)
          return item.label .. (item.draft and ' · missing answer' or item.missing and ' · goals only' or '')
        end,
      }, choose)
    end
    if not err and from_source and (pair.goalsOnly or pair.missing) then return show(pair) end
    if err or not pair.proof or not pair.source then
      active[tab] = nil
      return vim.notify('Proofline · ' .. (err and err.message or pair.status or 'No unique pair'))
    end
    show(pair)
  end)
  if not sent then
    active[tab] = nil
    vim.notify('Proofline · could not request the matching location')
  end
end

api.nvim_create_autocmd('TabClosed', { callback = function()
  for tab in pairs(active) do
    if not api.nvim_tabpage_is_valid(tab) then active[tab] = nil end
  end
end })

return M
