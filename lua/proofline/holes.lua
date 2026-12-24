local api = vim.api
local focus = require('proofline.focus')
local M = {}

local function refresh()
  vim.notify('Proofline · refresh holes with :RattleGoals!')
end

local function before(a, b)
  return a.line < b.line or a.line == b.line and a.character < b.character
end

local function holes(result)
  local list = {}
  for _, issue in ipairs(result.issues or {}) do
    if issue.diagnostic.code == 'hole' and issue.uri and issue.range then
      table.insert(list, issue)
    end
  end
  table.sort(list, function(a, b)
    if a.uri ~= b.uri then return a.uri < b.uri end
    return before(a.range.start, b.range.start)
  end)
  return list
end

function M.selected(result)
  local origin = result.origin
  if not origin or not origin.params.textDocument then return end
  local uri, pos = origin.params.textDocument.uri, origin.params.position
  local list = holes(result)
  for i, issue in ipairs(list) do
    if issue.uri == uri and not before(pos, issue.range.start) and before(pos, issue.range['end']) then
      return issue, i, #list
    end
  end
end

local function choose(panel, list, direction)
  local win = api.nvim_get_current_win()
  local link = win == panel.win and panel.links[api.nvim_win_get_cursor(win)[1]]
  local params = vim.lsp.util.make_position_params(win == panel.win and panel.source or win, 'utf-16')
  local uri, pos = params.textDocument.uri, params.position
  if link and link.diagnostic and link.diagnostic.code == 'hole' then
    if direction == 0 then return link end
    uri, pos = link.uri, link.range.start
  end
  local found = uri == panel.result.origin.params.textDocument.uri
  for _, issue in ipairs(list) do
    if issue.uri == uri then
      found = true
      if not before(pos, issue.range.start) and before(pos, issue.range['end']) then pos = issue.range.start end
    end
  end
  if not found then return end
  local previous
  for _, issue in ipairs(list) do
    if issue.uri < uri or issue.uri == uri and before(issue.range.start, pos) then previous = issue end
    if direction > 0 and (issue.uri > uri or issue.uri == uri and before(pos, issue.range.start)) then
      return issue
    end
  end
  if direction > 0 then return list[1] end
  return previous or list[#list]
end

local function locate(buf, issue)
  local first, last = issue.range.start, issue.range['end']
  if first.line ~= last.line or first.line >= api.nvim_buf_line_count(buf) then return end
  local text = api.nvim_buf_get_lines(buf, first.line, first.line + 1, true)[1]
  if text ~= issue.excerpt then return end
  local start = vim.str_byteindex(text, 'utf-16', first.character, true)
  local stop = vim.str_byteindex(text, 'utf-16', last.character, true)
  if stop > start and text:sub(start + 1, start + 1) == '?' then return { first.line + 1, start } end
end

local function visit(panel, issue, buf)
  if vim.uri_from_bufnr(buf) ~= issue.uri then return refresh() end
  local path = vim.uri_to_fname(issue.uri)
  if not api.nvim_buf_is_loaded(buf) then
    if vim.fn.filereadable(path) == 0 then return refresh() end
    if not pcall(vim.fn.bufload, buf) or not api.nvim_buf_is_loaded(buf) then return refresh() end
  end
  local ok, cursor = pcall(locate, buf, issue)
  if not ok or not cursor or vim.uri_from_bufnr(buf) ~= issue.uri then return refresh() end
  local tick = api.nvim_buf_get_changedtick(buf)
  local preview = panel.pinned or panel.result.origin.buf ~= buf
  local win
  for _, other in ipairs(api.nvim_tabpage_list_wins(0)) do
    if api.nvim_win_get_buf(other) == buf and api.nvim_win_get_config(other).relative == '' then
      win = other
      if win == panel.source then break end
    end
  end
  if not win then
    vim.bo[buf].buflisted = true
    win = api.nvim_open_win(buf, false, { win = panel.source, split = 'below' })
  end
  api.nvim_set_current_win(win)
  if api.nvim_get_current_buf() ~= buf or api.nvim_buf_get_changedtick(buf) ~= tick
    or vim.uri_from_bufnr(buf) ~= issue.uri then return refresh() end
  vim.cmd("normal! m'")
  api.nvim_win_set_cursor(win, cursor)
  vim.cmd('normal! zv')
  if preview then
    local lines = vim.split(issue.diagnostic.message, '\n', { plain = true })
    lines[1] = lines[1]:gsub('^this hole needs `(.*)`$', '⊢ %1')
    vim.lsp.util.open_floating_preview(lines, 'plaintext', { border = 'rounded', focus = false, max_height = 15 })
  end
end

function M.jump(panel, direction)
  local result = panel and panel.result
  local origin = result and result.origin
  if not origin or not result.revision then return refresh() end
  local client, source = origin.client, panel.source
  local win, cursor = api.nvim_get_current_win(), api.nvim_win_get_cursor(0)
  local caller = api.nvim_get_current_buf()
  local stamp, uri = api.nvim_buf_get_changedtick(caller), vim.uri_from_bufnr(caller)
  local token, serial = {}, panel.serial
  panel.holeRequest = token
  local function current()
    return panel.holeRequest == token and panel.serial == serial and panel.source == source
      and focus.current(panel, result)
      and api.nvim_get_current_buf() == caller and vim.uri_from_bufnr(caller) == uri
      and api.nvim_buf_get_changedtick(caller) == stamp
      and api.nvim_get_current_win() == win and vim.deep_equal(api.nvim_win_get_cursor(win), cursor)
  end
  if not current() then return refresh() end
  local list = holes(result)
  if #list == 0 then return vim.notify('Proofline · no reported holes · run :RattleGoals!') end
  local issue = choose(panel, list, direction)
  if not issue or not issue.excerpt or not issue.uri:match('^file:') then return refresh() end
  local buf = vim.uri_to_bufnr(issue.uri)
  local tick = api.nvim_buf_get_changedtick(buf)
  local params = vim.tbl_extend('force', origin.params, { remaining = true, revision = result.revision })
  -- Without a bufnr the client flushes pending edits across all proof files.
  local sent = client:request('proofline/goals', params, function(err, reply)
    if not current() then return end
    if err or type(reply) ~= 'table' or reply.revision ~= result.revision or not vim.deep_equal(list, holes(reply)) then
      focus.expire(panel, result)
      return refresh()
    end
    if not api.nvim_buf_is_valid(buf) or api.nvim_buf_get_changedtick(buf) ~= tick then return refresh() end
    visit(panel, issue, buf)
  end)
  if not sent then refresh() end
end

return M
