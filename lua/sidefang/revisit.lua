local api = vim.api
local M = {}
local pending

local function reason(item)
  local labels = {}
  for _, hop in ipairs(item.path) do labels[#labels + 1] = hop.label end
  return table.concat(labels, ' → ') .. '  ·  ' .. vim.fs.basename(vim.uri_to_fname(item.proof.uri))
    .. ':' .. (item.proof.range.start.line + 1)
end

local function jump(client, result, item)
  local win = api.nvim_get_current_win()
  for _, w in ipairs(api.nvim_tabpage_list_wins(0)) do
    if api.nvim_win_get_config(w).relative == '' and vim.uri_from_bufnr(api.nvim_win_get_buf(w)) == item.proof.uri then
      win = w
      break
    end
  end
  api.nvim_set_current_win(win)
  if vim.uri_from_bufnr(0) ~= item.proof.uri and vim.bo.modified
    and (not vim.o.hidden or vim.bo.bufhidden:match('^[udw]')) then
    vim.cmd.split()
  end
  if not vim.lsp.util.show_document(item.proof, client.offset_encoding, { focus = true }) then return end
  vim.w.sidefang_revisit = {
    client = client.id, revision = result.revision, seed = result.seed, gaps = result.gaps,
    origin = result.origin, item = item,
  }
  local panel = require('sidefang.info').panel()
  if panel and not panel.pinned and panel.remaining ~= nil and vim.fn.exists(':RattleGoals') == 2 then
    vim.cmd.RattleGoals()
  else
    vim.notify('Sidefang · ' .. result.seed .. ' → ' .. reason(item) .. '\n:RattleWorkbench for trace and verification')
  end
end

function M.choose(buf)
  local client = vim.lsp.get_clients({ bufnr = buf, name = 'rattle_lsp' })[1]
  if not client then return vim.notify('Sidefang · waiting for the language server') end
  local win, tick = api.nvim_get_current_win(), api.nvim_buf_get_changedtick(buf)
  local cursor = api.nvim_win_get_cursor(win)
  local params = vim.lsp.util.make_position_params(win, client.offset_encoding)
  local token = {}
  pending = token
  local function current()
    return pending == token and api.nvim_get_current_win() == win and api.nvim_get_current_buf() == buf
      and api.nvim_buf_get_changedtick(buf) == tick and vim.uri_from_bufnr(buf) == params.textDocument.uri
      and vim.deep_equal(api.nvim_win_get_cursor(win), cursor)
      and #vim.lsp.get_clients({ bufnr = buf, id = client.id }) > 0
  end
  local function request(receive)
    -- Flush every attached document, including edits made in the answer picker.
    local sent = client:request('proofline/revisit', params, function(err, result)
      if not current() then return end
      if err or type(result) ~= 'table' then
        return vim.notify('Sidefang · ' .. (err and err.message or 'No path result'))
      end
      receive(result)
    end)
    if not sent then vim.notify('Sidefang · could not request proof paths') end
  end
  request(function(result)
    if result.status then return vim.notify('Sidefang · ' .. result.status) end
    local gaps = #result.gaps > 0 and (' · ' .. table.concat(result.gaps, ' · ')) or ''
    if #result.items == 0 then
      return vim.notify('Sidefang · no local written path from ' .. result.seed .. gaps)
    end
    vim.ui.select(result.items, {
      prompt = 'Local source paths from ' .. result.seed .. gaps,
      format_item = reason,
    }, function(item)
      if not item or not current() then return end
      request(function(latest)
        pending = nil
        if latest.revision == result.revision and vim.iter(latest.items):any(function(other)
          return vim.deep_equal(other, item)
        end) then
          return jump(client, latest, item)
        end
        vim.notify('Sidefang · inputs changed, run :RattleRevisit again')
      end)
    end)
  end)
end

-- Walk the returned trace from the answer towards the seed. Only a matching
-- definition within that very parent can supply a printed count for a hop.
local function printed(path, tree)
  local counts = {}
  if not tree or tree.evidence ~= 'printed' then return counts end
  for i = #path, 2, -1 do
    local found
    for _, node in ipairs(tree.items) do
      if vim.deep_equal(node.declaration, path[i - 1].declaration) then
        if found then return counts end
        found = node
      end
    end
    if not found then break end
    counts[i] = found.printed
    tree = found.branch
    if not tree then break end
  end
  return counts
end

function M.render(panel, goal, add)
  local result = panel.result
  if panel.stale or not result or not result.origin or not api.nvim_win_is_valid(panel.source) then return end
  local route = vim.w[panel.source].sidefang_revisit
  if not route or route.revision ~= result.revision or route.client ~= result.origin.client.id then return end
  local item = route.item
  if not goal.observation or item.owner ~= goal.observation.owner or item.field ~= goal.name
    or not vim.deep_equal(item.proof, goal.proof) then return end
  local counts = printed(item.path, panel.trace and panel.trace.goal == goal and panel.trace.tree)
  add('Revisit · inferred within this crate', nil, 'Statement')
  add('  ' .. route.seed, route.origin, 'Identifier')
  for i, hop in ipairs(item.path) do
    local note = counts[i] and ('printed ' .. counts[i]) or 'source only'
    add('  → ' .. hop.label .. '  ·  ' .. note, hop.use, 'Identifier')
  end
  for _, gap in ipairs(route.gaps) do add('  ' .. gap, nil, 'Comment') end
  add('  Enter use · E inspect · v verify crate', nil, 'Comment')
end

return M
