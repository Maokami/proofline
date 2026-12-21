local api = vim.api
local M = {}
local trial = api.nvim_create_namespace('proofline.trial')
local theorem = api.nvim_create_namespace('proofline.theorem')
local active = { [trial] = {}, [theorem] = {} }

local function colors()
  for name, group in pairs({
    Pending = 'DiagnosticWarn', Generated = 'DiagnosticInfo',
    Remaining = 'DiagnosticError', Theorem = 'DiagnosticOk',
  }) do
    api.nvim_set_hl(0, 'Proofline' .. name, { default = true, link = group })
  end
end
colors()
local group = api.nvim_create_augroup('ProoflineProgress', { clear = true })
api.nvim_create_autocmd('ColorScheme', { group = group, callback = colors })

local function clear(ns, buf)
  active[ns][buf] = nil
  if api.nvim_buf_is_loaded(buf) then api.nvim_buf_clear_namespace(buf, ns, 0, -1) end
end

function M.clear(buf) clear(trial, buf) end

local function mark(ns, buf, first, last, kind)
  if vim.g.proofline_progress == false then return end
  local count = api.nvim_buf_line_count(buf)
  for line = math.max(1, first), math.min(count, last) do
    api.nvim_buf_set_extmark(buf, ns, line - 1, 0, {
      sign_text = '▎', sign_hl_group = 'Proofline' .. kind,
      priority = ns == trial and 8 or 7,
    })
  end
end

local function begin(ns, buf)
  clear(ns, buf)
  local tick = api.nvim_buf_get_changedtick(buf)
  local token = {}
  active[ns][buf] = token
  return function()
    return active[ns][buf] == token and api.nvim_buf_is_loaded(buf)
      and api.nvim_buf_get_changedtick(buf) == tick
  end
end

function M.start(buf, line, remaining, params)
  local current = begin(trial, buf)
  local position = params or vim.lsp.util.make_position_params(0, 'utf-16')
  -- Cached trials usually finish before any processing sign is needed.
  vim.defer_fn(function()
    if not current() or vim.g.proofline_progress == false then return end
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
    for _, n in ipairs(reply.lines) do
      mark(trial, buf, n, n, remaining and 'Remaining' or 'Generated')
    end
  end
end

function M.verify(buf, client)
  local current = begin(theorem, buf)
  mark(theorem, buf, 1, api.nvim_buf_line_count(buf), 'Pending')
  local function finish(err, result)
    if not current() then return end
    clear(theorem, buf)
    if result and result.verified then
      mark(theorem, buf, 1, api.nvim_buf_line_count(buf), 'Theorem')
    end
    local status = err and err.message or result.status
    if api.nvim_get_current_buf() == buf then
      vim.lsp.util.open_floating_preview(vim.split(status, '\n'), 'rattle', { border = 'rounded' })
    end
  end
  if not client:request('proofline/verify', { textDocument = { uri = vim.uri_from_bufnr(buf) } }, finish, buf) then
    finish({ message = 'Could not request Rattle verification' })
  end
end

api.nvim_create_autocmd({ 'TextChanged', 'TextChangedI', 'TextChangedP', 'BufWritePost', 'BufUnload', 'LspDetach' }, {
  group = group,
  callback = function(event)
    local buf = event.buf
    if not api.nvim_buf_is_valid(buf) then return end
    local ft = vim.bo[buf].filetype
    if ft ~= 'rattle' and ft ~= 'antt' then return end
    for _, b in ipairs(api.nvim_list_bufs()) do
      if api.nvim_buf_is_loaded(b) and vim.bo[b].filetype == 'rattle' then
        M.clear(b)
        clear(theorem, b)
      end
    end
  end,
})
return M
