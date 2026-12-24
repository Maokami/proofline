local api = vim.api
local M = {}

local function matches(buf, pair)
  local lines = api.nvim_buf_get_lines(buf, 0, -1, true)
  return vim.uri_from_bufnr(buf) == pair.proof.uri
    and vim.fn.sha256(table.concat(lines, '\n')) == pair.draft.digest
    and (lines[pair.proof.range.start.line + 1] or ''):match('^}')
end

function M.preview(pair, win, client, params, current)
  local buf = api.nvim_win_get_buf(win)
  local tick = api.nvim_buf_get_changedtick(buf)
  local cursor = api.nvim_win_get_cursor(win)
  local function ready()
    if not current() or not api.nvim_win_is_valid(win) or api.nvim_win_get_buf(win) ~= buf
      or api.nvim_buf_get_changedtick(buf) ~= tick or not vim.deep_equal(api.nvim_win_get_cursor(win), cursor)
      or not matches(buf, pair) then
      vim.notify('Proofline · draft expired, reopen Workbench')
      return false
    end
    local opts = vim.bo[buf]
    if not opts.modifiable or opts.readonly or opts.buftype ~= '' then
      vim.notify('Proofline · missing answer in a read-only buffer')
      return false
    end
    return true
  end
  if not ready() then return end
  local row = pair.proof.range.start.line
  local preview = ('Missing answer · %s:%d'):format(vim.fn.fnamemodify(api.nvim_buf_get_name(buf), ':t'), row + 1)
  local insert = 'Insert unsaved draft: ' .. pair.draft.text
  vim.ui.select({ 'Keep unchanged', insert }, { prompt = preview }, function(choice)
    if choice ~= insert or not ready() then return end
    -- A second request also checks for new answers in other files.
    local sent = client:request('proofline/pair', params, function(err, reply)
      if not ready() then return end
      if err or type(reply) ~= 'table' or not vim.tbl_contains(reply.pairs or { reply }, function(item)
        return vim.deep_equal(item, pair)
      end, { predicate = true }) then
        return vim.notify('Proofline · answer target changed, reopen Workbench')
      end
      api.nvim_buf_set_lines(buf, row, row, true, { pair.draft.text })
      api.nvim_win_set_cursor(win, { row + 1, pair.draft.text:find('?', 1, true) - 1 })
      vim.notify('Proofline · inserted an unsaved hole · run :RattleGoals! to inspect it')
    end)
    if not sent then vim.notify('Proofline · could not recheck the draft') end
  end)
end

return M
