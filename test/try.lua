local api = vim.api
local get_clients = vim.lsp.get_clients

local function check()
  local try = require('proofline.try')
  local buf = api.nvim_get_current_buf()
  api.nvim_buf_set_name(buf, vim.fn.tempname() .. '.antt')
  api.nvim_buf_set_lines(buf, 0, -1, false, { '?goal' })
  local replies, previews = {}, {}
  local function server(id)
    local client = { id = id, offset_encoding = 'utf-16' }
    function client:request(method, params, reply, target)
      assert(method == 'proofline/try' and target == nil)
      assert(params.textDocument.uri == vim.uri_from_bufnr(buf))
      table.insert(replies, function()
        reply(nil, { status = 'Checked', edit = {
          newText = params.term,
          range = { start = { line = 0, character = 0 }, ['end'] = { line = 0, character = 5 } },
        } })
      end)
      return true
    end
    return client
  end
  local client = server(1)
  vim.lsp.get_clients = function(opts)
    if opts.bufnr == buf and (not opts.id or opts.id == client.id) then return { client } end
    return {}
  end
  vim.lsp.util.open_floating_preview = function(lines) table.insert(previews, lines) end
  vim.notify = function() end
  local function attempt(term, count)
    try.run(buf, { args = term, bang = true })
    assert(#replies == count, term)
  end
  local function detach(id)
    api.nvim_exec_autocmds('LspDetach', { buffer = buf, data = { client_id = id } })
  end

  attempt('renamed', 1)
  api.nvim_buf_set_name(buf, vim.fn.tempname() .. '.antt')
  replies[1]()
  assert(api.nvim_get_current_line() == '?goal' and #previews == 0)

  attempt('disconnected', 2)
  detach(99)
  attempt('duplicate', 2)
  detach(1)
  client = server(2)
  attempt('retry', 3)
  replies[2]()
  assert(api.nvim_get_current_line() == '?goal' and #previews == 0)
  attempt('still checking', 3)
  replies[3]()
  assert(api.nvim_get_current_line() == 'retry' and #previews == 1)

  api.nvim_buf_set_lines(buf, 0, -1, false, { '?goal' })
  attempt('read-only', 4)
  vim.bo[buf].readonly = true
  replies[4]()
  assert(#previews == 2 and previews[2][2]:find('read%-only') and api.nvim_get_current_line() == '?goal')
  vim.bo[buf].readonly = false
  attempt('wiped', 5)
  api.nvim_buf_delete(buf, { force = true })
  replies[5]()
  assert(#previews == 2)
  print('Proofline candidate rename, detach, retry and stale replies passed')
end

local ok, err = xpcall(check, debug.traceback)
vim.lsp.get_clients = get_clients
if not ok then print(err); vim.cmd('cquit!') end
vim.cmd('qa!')
