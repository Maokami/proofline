local api = vim.api
local M = {}

local driver_labels = {
  responded = 'Typed driver responded',
  reused = 'Typed result · cached or shared',
  configured = 'Driver configured · no check',
  disabled = 'No typed driver',
  failed = 'Typed check failed',
  unavailable = 'Typed driver unavailable',
}

function M.header(panel, result, add)
  local driver = driver_labels[result.driver]
  if driver then
    local warn = result.driver == 'unavailable' or result.driver == 'failed'
    add(driver, nil, warn and 'DiagnosticWarn' or 'Comment')
  end
  if panel.stale then add('Stale view · refresh before using links', nil, 'DiagnosticWarn') end
end

-- The selected item can be rendered first or be the only field in an answer.
-- Count only goals on its source line in the compiler's original order.
function M.ordinal(result, goal)
  if not goal.line or goal.line == 0 then return '' end
  local total, index = 0, nil
  for _, item in ipairs(result.timeline or result.goals) do
    if item.line == goal.line then
      total = total + 1
      if item.name == goal.name then
        if index then return '' end
        index = total
      end
    end
  end
  return index and ('  ·  %d / %d'):format(index, total) or ''
end

function M.owned(panel)
  return api.nvim_win_is_valid(panel.win) and api.nvim_buf_is_valid(panel.buf)
    and api.nvim_win_get_buf(panel.win) == panel.buf
end

function M.current(panel, result)
  if not M.owned(panel) or panel.stale or panel.result ~= result then return false end
  local origin = result and result.origin
  if not origin or not api.nvim_win_is_valid(panel.source)
    or api.nvim_win_get_buf(panel.source) ~= origin.buf
    or api.nvim_buf_get_changedtick(origin.buf) ~= origin.tick then return false end
  local doc = origin.params.textDocument
  return not doc or vim.uri_from_bufnr(origin.buf) == doc.uri
    and #vim.lsp.get_clients({ bufnr = origin.buf, name = 'rattle_lsp', id = origin.client.id }) > 0
end

function M.expire(panel, result)
  if not M.owned(panel) or panel.result ~= result or panel.stale then return end
  panel.stale = true
  result.attempt, result.verification = nil, nil
  require('proofline.progress').invalidate(result.origin.client)
  panel.redraw()
end

local function request(panel, goal, action, path, receive)
  local result = panel.result
  if not M.current(panel, result) then return end
  local origin = result.origin
  local params = vim.tbl_extend('force', origin.params, {
    action = action, revision = result.revision, name = goal.name, claim = goal.claim,
    observation = goal.observation, path = path,
  })
  local function done(err, reply)
    if not M.current(panel, result) then return end
    if reply and reply.status then return M.expire(panel, result) end
    receive(reply, err and err.message)
    if panel.goals[panel.selected] == goal then panel.redraw() end
  end
  if not origin.client:request('proofline/explore', params, done, origin.buf) then
    vim.schedule(function() done({ message = 'Could not query proof references' }) end)
  end
end

local function expand(panel, goal, node)
  if node.branch then
    node.branch = nil
    return
  end
  local pending = { pending = true }
  node.branch = pending
  request(panel, goal, 'children', node.path, function(reply, err)
    if node.branch == pending then node.branch = reply or { error = err } end
  end)
end

function M.toggle(panel)
  local goal = panel.goals and panel.goals[panel.selected]
  if not goal or not goal.proof then return vim.notify('Proofline · select a goal with an answer') end
  if not M.current(panel, panel.result) then return vim.notify('Proofline · refresh goals') end
  expand(panel, goal, goal)
  panel.redraw()
  api.nvim_win_set_cursor(panel.win, { panel.headings[panel.selected], 0 })
end

local function tree(panel, goal, branch, add)
  if branch.pending then return add('  Reading references…', nil, 'Comment') end
  if branch.error then return add('  ' .. branch.error, nil, 'DiagnosticWarn') end
  if #branch.items == 0 then return add('  No further source matches', nil, 'Comment') end
  for _, node in ipairs(branch.items) do
    local prefix = string.rep('  ', node.depth)
    local marker = node.expandable and (node.branch and '▾ ' or '▸ ') or '↳ '
    local label = prefix .. marker .. node.label
    local detail = node.detail
    if node.declaration and detail ~= 'Depth limit' and detail ~= 'Cycle' then
      detail = vim.fs.basename(vim.uri_to_fname(node.declaration.uri)) .. ':' .. (node.declaration.range.start.line + 1)
    end
    local line = add(label .. '  ·  ' .. detail, node.declaration or node, 'Identifier', #label)
    if node.expandable then
      panel.branches[line] = function() expand(panel, goal, node) end
    end
    if node.branch then tree(panel, goal, node.branch, add) end
  end
  if branch.truncated then add('  More references omitted', nil, 'DiagnosticWarn') end
end

local function refs(add, title, items)
  if #items == 0 then return end
  add(title, nil, 'Statement')
  for i, item in ipairs(items) do
    if i > 4 then
      add(('  +%d more · D to explore'):format(#items - 4), nil, 'Comment')
      break
    end
    add('  ' .. item.label, item.declaration or item, 'Identifier')
  end
end

function M.render(panel, goal, width, add)
  if not goal.proof then return end
  if goal.branch then
    add('Dependencies · source candidates', nil, 'Statement')
    add('  Space expand/collapse · Enter jump', nil, 'Comment')
    tree(panel, goal, goal.branch, add)
    return true
  end
  if goal.summary == nil and not panel.stale then
    goal.summary = false
    request(panel, goal, 'summary', nil, function(reply) goal.summary = reply and reply.summary or false end)
  end
  local summary = goal.summary
  if not summary then return end
  refs(add, 'Referenced fields · source', summary.projections)
  refs(add, 'Helper candidates', summary.helpers)
  if summary.truncated then add('  More references omitted', nil, 'DiagnosticWarn') end
  local text = summary.preview
  if text ~= '' then
    if vim.fn.strdisplaywidth(text) > width then
      local tactic = text:match('^(%a+ only) %(')
      if tactic then
        text = tactic .. ' (…)'
      else
        text = vim.fn.strcharpart(text, 0, width - 1)
        while vim.fn.strdisplaywidth(text) >= width do
          text = vim.fn.strcharpart(text, 0, vim.fn.strchars(text) - 1)
        end
        text = text .. '…'
      end
    end
    add('Answer · source preview', nil, 'Statement')
    add('  ' .. text, goal.proof, 'String')
  end
  return #summary.projections > 0 or #summary.helpers > 0
end

function M.verify(panel)
  local result = panel.result
  if not M.current(panel, result) or not result.revision then return vim.notify('Proofline · refresh goals first') end
  local client = result.origin.client
  local root = client.config.root_dir
  local entry
  for buf in pairs(client.attached_buffers) do
    if api.nvim_buf_is_loaded(buf) and root then
      local rel = vim.fs.relpath(root, api.nvim_buf_get_name(buf))
      if rel == 'src/main.rt' or rel == 'src/lib.rt' then
        if entry then return vim.notify('Proofline · ambiguous crate entry point') end
        entry = buf
      end
    end
  end
  if not entry then return vim.notify('Proofline · open src/main.rt or src/lib.rt first') end
  local attempt = {}
  result.attempt, result.receipt = attempt, nil
  result.verification = 'Checking crate theorem…'
  panel.redraw()
  require('proofline.progress').verify(entry, client, function(status, stale, receipt)
    if result.attempt ~= attempt then return end
    if stale or not M.current(panel, result) then return M.expire(panel, result) end
    result.receipt = receipt
    result.verification = status:match('^[^\r\n]+') or 'No theorem result'
    panel.redraw()
  end, result.revision)
end

return M
