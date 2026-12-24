local api = vim.api
local active = {}
local M = {}

api.nvim_create_autocmd({ 'LspDetach', 'BufWipeout', 'BufFilePost' }, {
  group = api.nvim_create_augroup('ProoflineTry', { clear = true }),
  callback = function(event)
    local request = active[event.buf]
    if request and (event.event ~= 'LspDetach' or event.data.client_id == request.client_id) then
      active[event.buf] = nil
    end
  end,
})

function M.run(buf, opts)
  local client = vim.lsp.get_clients({ bufnr = buf, name = 'rattle_lsp' })[1]
  if not client then return vim.notify('Proofline · waiting for the language server') end
  local win, tick = api.nvim_get_current_win(), api.nvim_buf_get_changedtick(buf)
  local params = vim.lsp.util.make_position_params(win, client.offset_encoding)
  local cursor = api.nvim_win_get_cursor(win)
  local function current()
    return api.nvim_get_current_win() == win and api.nvim_get_current_buf() == buf
      and vim.uri_from_bufnr(buf) == params.textDocument.uri
      and vim.lsp.get_clients({ bufnr = buf, id = client.id })[1] ~= nil
      and api.nvim_buf_get_changedtick(buf) == tick and vim.deep_equal(api.nvim_win_get_cursor(win), cursor)
  end
  local function check(term)
    if not term or term == '' or not current() then return end
    if active[buf] then return vim.notify('Proofline · a candidate is already being checked') end
    local request = { client_id = client.id }
    active[buf] = request
    params.term = term
    vim.notify('Proofline · checking a temporary proof candidate…')
    local sent = client:request('proofline/try', params, function(err, result)
      if active[buf] ~= request then return end
      active[buf] = nil
      if not current() then return vim.notify('Proofline · cursor or buffer changed, discarded candidate') end
      local status = err and err.message or result.status
      if not err and result.edit then
        if opts.bang and vim.bo[buf].modifiable and not vim.bo[buf].readonly then
          vim.lsp.util.apply_text_edits({ result.edit }, buf, client.offset_encoding)
          status = status .. '\nApplied in this buffer · unsaved'
        elseif opts.bang then
          status = status .. '\nPreview only · buffer is read-only'
        else
          status = status .. '\nPreview only · use :RattleTry! to check and apply'
        end
      end
      vim.lsp.util.open_floating_preview(vim.split(status, '\n'), 'plaintext', { border = 'rounded' })
    end)
    if not sent and active[buf] == request then
      active[buf] = nil
      vim.notify('Proofline · could not request a candidate check')
    end
  end
  if opts.suggest then
    if active[buf] then return vim.notify('Proofline · a candidate is already being checked') end
    local request = { client_id = client.id }
    active[buf] = request
    local sent = client:request('proofline/suggestions', params, function(err, reply)
      if active[buf] ~= request then return end
      active[buf] = nil
      if not current() then return end
      if err or not reply or not reply.items or #reply.items == 0 then
        return vim.notify('Proofline · ' .. (err and err.message or reply and reply.status or 'No local candidates'))
      end
      params.revision = reply.revision
      vim.ui.select(reply.items, {
        prompt = 'AnTT · source candidates · unchecked',
        format_item = function(item) return item.application .. '  ·  ' .. item.detail end,
      }, function(item)
        if not item or not current() then return end
        vim.ui.input({ prompt = 'Edit and preview AnTT term: ', default = item.application }, check)
      end)
    end)
    if not sent and active[buf] == request then
      active[buf] = nil
      vim.notify('Proofline · could not request local candidates')
    end
    return
  end
  if opts.args ~= '' then return check(opts.args) end
  local prompt = opts.bang and 'Check and apply AnTT term: ' or 'Preview AnTT term: '
  vim.ui.input({ prompt = prompt }, check)
end

return M
