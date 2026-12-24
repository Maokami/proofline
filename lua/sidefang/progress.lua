local api = vim.api
local M = {}
local enabled = require('sidefang.enabled')
local trial = api.nvim_create_namespace('sidefang.trial')
local operation = api.nvim_create_namespace('sidefang.operation')
local theorem = api.nvim_create_namespace('sidefang.theorem')
local locations, verified = {}, {}
local latest = setmetatable({}, { __mode = 'k' })
local active = { [trial] = {}, [theorem] = {} }

local function colors()
  for name, group in pairs({
    Pending = 'DiagnosticWarn', Generated = 'DiagnosticInfo',
    Remaining = 'DiagnosticError', Theorem = 'DiagnosticOk',
  }) do
    api.nvim_set_hl(0, 'Proofline' .. name, { default = true, link = group })
    api.nvim_set_hl(0, 'Sidefang' .. name, { default = true, link = 'Proofline' .. name })
  end
end
colors()
local group = api.nvim_create_augroup('SidefangProgress', { clear = true })
api.nvim_create_autocmd('ColorScheme', { group = group, callback = colors })

local function clear(ns, buf, finished)
  if ns == theorem then verified[buf] = nil end
  if ns == trial then
    locations[buf] = nil
    if api.nvim_buf_is_loaded(buf) then api.nvim_buf_clear_namespace(buf, operation, 0, -1) end
  end
  local old = active[ns][buf]
  active[ns][buf] = nil
  if not finished and old and old.cancel then old.cancel() end
  if api.nvim_buf_is_loaded(buf) then api.nvim_buf_clear_namespace(buf, ns, 0, -1) end
end

function M.clear(buf) clear(trial, buf) end

function M.invalidate(client)
  for buf in pairs(client.attached_buffers or {}) do
    clear(trial, buf)
    clear(theorem, buf)
  end
  require('sidefang.info').refresh_evidence(client)
end

local function mark(ns, buf, first, last, kind)
  if not enabled('progress') then return end
  local count = api.nvim_buf_line_count(buf)
  for line = math.max(1, first), math.min(count, last) do
    api.nvim_buf_set_extmark(buf, ns, line - 1, 0, {
      sign_text = '▎', sign_hl_group = 'Sidefang' .. kind,
      priority = ns == trial and 8 or 7,
    })
  end
end

local function begin(ns, buf, cancel)
  clear(ns, buf)
  local tick = api.nvim_buf_get_changedtick(buf)
  local token = { cancel = cancel }
  active[ns][buf] = token
  return function()
    return active[ns][buf] == token and api.nvim_buf_is_loaded(buf)
      and api.nvim_buf_get_changedtick(buf) == tick
  end
end

function M.describe(step)
  if step.state == 'diagnostics' then return 'trial diagnostics', 'DiagnosticWarn' end
  if step.count == 0 then
    return step.state == 'remaining' and 'none reported with answers' or 'no matched goal', 'Comment'
  end
  return ('%d %s'):format(step.count, step.state),
    step.state == 'remaining' and 'SidefangRemaining' or 'SidefangGenerated'
end

local function highlight(buf, step)
  if not step or not enabled('progress') then return end
  local first, last = step.range.start, step.range['end']
  if last.line >= api.nvim_buf_line_count(buf) or first.line > last.line then return end
  local function byte(pos)
    local line = api.nvim_buf_get_lines(buf, pos.line, pos.line + 1, true)[1]
    return vim.str_byteindex(line, 'utf-16', pos.character, true)
  end
  local row = first.line
  local stop = last
  if step.kind == 'loop' and last.line > row then
    stop = { line = row, character = vim.str_utfindex(api.nvim_buf_get_lines(buf, row, row + 1, true)[1], 'utf-16') }
  end
  local label, color = M.describe(step)
  api.nvim_buf_set_extmark(buf, operation, row, byte(first), {
    end_row = stop.line, end_col = byte(stop), hl_group = 'Underlined', hl_mode = 'combine',
    virt_text = { { ('  %s · %s'):format(step.label, label), color } }, priority = 80,
  })
end

function M.start(buf, line, remaining, params)
  local current = begin(trial, buf)
  local position = params or vim.lsp.util.make_position_params(0, 'utf-16')
  -- Cached trials usually finish before any processing sign is needed.
  vim.defer_fn(function()
    if not current() or not enabled('progress') then return end
    local client = vim.lsp.get_clients({ bufnr = buf, name = 'rattle_lsp' })[1]
    if not client then return end
    client:request('proofline/scope', position, function(_, range)
      if current() and range and range.first <= line and range.last >= line then
        mark(trial, buf, range.first, range.last, 'Pending')
      end
    end, buf)
  end, 150)
  return function(err, reply)
    if not current() then return end
    M.clear(buf)
    if err or not reply or not reply.lines then return end
    highlight(buf, reply.selectedStep)
    locations[buf] = { tick = api.nvim_buf_get_changedtick(buf), lines = reply.lines, scope = reply.scope }
    for _, n in ipairs(reply.lines) do
      mark(trial, buf, n, n, remaining and 'Remaining' or 'Generated')
    end
  end
end

function M.jump(buf, direction)
  local record = locations[buf]
  if not record or record.tick ~= api.nvim_buf_get_changedtick(buf) then
    return vim.notify('Sidefang · wait for :RattleGoals or :RattleGoals!')
  end
  local scope = record.scope
  local pos = vim.lsp.util.make_position_params(0, 'utf-16').position
  local function before(limit)
    return pos.line < limit.line or (pos.line == limit.line and pos.character < limit.character)
  end
  if not scope or before(scope.start) or not before(scope['end']) then
    return vim.notify('Sidefang · cached goals belong to another function')
  end
  local row = pos.line + 1
  local lines = record.lines
  for i = 1, #lines do
    local n = lines[direction == 1 and i or #lines - i + 1]
    if (n - row) * direction > 0 and n > scope.start.line and n <= scope['end'].line + 1 then
      vim.cmd("normal! m'")
      api.nvim_win_set_cursor(0, { n, 0 })
      vim.cmd('normal! ^zv')
      return
    end
  end
  vim.notify('Sidefang · no further goal lines in this function')
end

function M.receipt(client, revision)
  for _, receipt in pairs(verified) do
    if receipt.client == client.id and receipt.revision == revision then return receipt end
  end
end

-- Only incoming replies can advance the workspace revision. A pinned tab may
-- render an older result many times after another tab has checked new inputs.
function M.observe(client, result)
  local revision = result and result.revision
  local previous = latest[client]
  if type(revision) ~= 'number' then return true end
  if previous and revision < previous then return false end
  latest[client] = revision
  local changed = previous ~= revision
  for buf, receipt in pairs(verified) do
    if receipt.client == client.id and (receipt.revision < revision or result.detached
        or result.proofState == 'invalidated') then
      clear(theorem, buf)
      changed = true
    end
  end
  if changed then require('sidefang.info').refresh_evidence(client, revision) end
  return true
end

function M.verify(buf, client, report, revision)
  local previous = verified[buf]
  local current = begin(theorem, buf, report and function() report('Check superseded · verify again') end)
  if previous then require('sidefang.info').refresh_evidence(client) end
  mark(theorem, buf, 1, api.nvim_buf_line_count(buf), 'Pending')
  local function finish(err, result)
    if not current() then return end
    clear(theorem, buf, true)
    if not err and result and ((revision and result.revision and result.revision ~= revision)
        or not M.observe(client, result)) then
      result = { stale = true, status = 'Sources changed, retry' }
    end
    if not err and result and result.verified and result.proofState == 'crate'
      and result.detached == false and not result.stale and type(result.revision) == 'number' then
      verified[buf] = { client = client.id, revision = result.revision }
      mark(theorem, buf, 1, api.nvim_buf_line_count(buf), 'Theorem')
      require('sidefang.info').refresh_evidence(client)
    end
    local status = err and err.message or result and result.status or 'No theorem result'
    if report then report(status, result and result.stale, verified[buf]) end
    if not report and api.nvim_get_current_buf() == buf then
      vim.lsp.util.open_floating_preview(vim.split(status, '\n'), 'rattle', { border = 'rounded' })
    end
  end
  -- A proof panel can request verification while another buffer has pending edits.
  local request = { textDocument = { uri = vim.uri_from_bufnr(buf) }, revision = revision }
  if not client:request('proofline/verify', request, finish) then
    finish({ message = 'Could not request Rattle verification' })
  end
end

api.nvim_create_autocmd({ 'TextChanged', 'TextChangedI', 'TextChangedP', 'BufWritePost', 'BufFilePost', 'BufUnload', 'LspDetach' }, {
  group = group,
  callback = function(event)
    local buf = event.buf
    if not api.nvim_buf_is_valid(buf) then return end
    local ft = vim.bo[buf].filetype
    local name = vim.fs.basename(api.nvim_buf_get_name(buf))
    if ft ~= 'rattle' and ft ~= 'antt' and name ~= 'BUILD' and name ~= 'BUILD.bazel' then return end
    if event.event == 'BufUnload' then locations[buf] = nil end
    for _, b in ipairs(api.nvim_list_bufs()) do
      if api.nvim_buf_is_loaded(b) and vim.bo[b].filetype == 'rattle' then
        M.clear(b)
        clear(theorem, b)
      end
    end
  end,
})
return M
