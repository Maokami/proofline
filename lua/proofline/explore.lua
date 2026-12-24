local api = vim.api
local M = {}
local focus = require('proofline.focus')

local function token()
  local text = api.nvim_get_current_line()
  local pos, from = api.nvim_win_get_cursor(0)[2], 0
  while from <= pos do
    local word, start, stop = unpack(vim.fn.matchstrpos(text, [[[^[:space:](){}⦃⦄⟦⟧,;:@"…]\+]], from))
    if start < 0 or start > pos then return end
    if pos < stop then
      if text:sub(stop + 1, stop + 3) == '…' then return end
      local name = word:gsub('^%.+', ''):gsub('%.*$', '')
      if name ~= '' then return name end
    end
    from = stop
  end
end

local function context(panel)
  local result = panel.result
  if not result or not result.origin then return end
  local origin = result.origin
  if not focus.current(panel, result) then
    vim.notify('Proofline · source changed, refresh goals')
    return
  end
  return origin
end

local function active(panel, result)
  return api.nvim_win_is_valid(panel.win) and panel.result == result and context(panel)
end

local prompts = {
  references = 'Proof source references',
  search = 'Local AnTT candidates · unchecked',
  definition = 'AnTT declarations by name',
}

local function explore(panel, action, query)
  local origin = context(panel)
  if not origin then return end
  local result, goal = panel.result, panel.goals[panel.selected]
  if not goal then return vim.notify('Proofline · expand a goal first') end
  if action == 'references' and not goal.proof then return vim.notify('Proofline · no unique answer') end
  if goal.missingSource then return vim.notify('Proofline · no source reported for this goal') end
  local params = vim.tbl_extend('force', origin.params, {
    revision = result.revision, action = action, query = query, name = goal.name, claim = goal.claim,
    observation = goal.observation,
  })
  local function receive(err, reply)
    if not active(panel, result) then return end
    if reply and reply.status then return focus.expire(panel, result) end
    if panel.goals[panel.selected] ~= goal then return end
    if err then return vim.notify(err.message, vim.log.levels.ERROR) end
    if #reply.items == 0 then return vim.notify(prompts[action] .. ' · no matches') end
    vim.ui.select(reply.items, {
      prompt = prompts[action] .. ' · ' .. goal.name,
      format_item = function(item)
        return ('%s  ·  %s:%d  %s'):format(item.label, vim.fs.basename(vim.uri_to_fname(item.uri)),
          item.range.start.line + 1, item.detail:gsub('%s+', ' '))
      end,
    }, function(item)
      if not item or not active(panel, result) or panel.goals[panel.selected] ~= goal then return end
      api.nvim_set_current_win(panel.source)
      vim.lsp.util.show_document(item, panel.encoding, { focus = true })
    end)
  end
  if not origin.client:request('proofline/explore', params, receive, origin.buf) then
    vim.notify('Proofline · could not request ' .. prompts[action])
  end
end

local function inspect(panel)
  local word = token()
  local goal = panel.result and panel.goals[panel.selected]
  if panel.base and panel.baseLines[api.nvim_win_get_cursor(panel.win)[1]] then goal = panel.base end
  if not word or not goal then return end
  local name = word:gsub('^known%.', ''):match('^[^.]+')
  if goal.summary then
    for _, ref in ipairs(goal.summary.projections) do
      if word == ref.label then name = word:match('^[^.]+%.([^.]+)') or name end
    end
  end
  local matches = {}
  for _, list in ipairs({ goal.facts, goal.given }) do
    for _, entry in ipairs(list) do
      if entry:gsub('^given ', ''):match('^(%S+) :') == name then table.insert(matches, entry) end
    end
  end
  if #matches == 0 then return explore(panel, 'definition', word) end
  table.insert(matches, 1, goal.name .. ' · ' .. name)
  vim.lsp.util.open_floating_preview(matches, 'plaintext', { border = 'rounded', max_width = 86, max_height = 22 })
end

local function timeline(panel)
  local result = panel.result
  if not context(panel) or not result.timeline or #result.timeline == 0 then return end
  vim.ui.select(result.timeline, {
    prompt = 'Goals in source order · line / goal / context',
    format_item = function(row)
      local label = ('%4s  %s  ·  %d facts, %d given'):format(row.line == 0 and '—' or tostring(row.line), row.name, row.facts, row.given)
      if #row.added > 0 then label = label .. '  +' .. table.concat(row.added, ', ') end
      if #row.removed > 0 then label = label .. '  −' .. table.concat(row.removed, ', ') end
      return label
    end,
  }, function(row)
    if not row or not active(panel, result) then return end
    for i, goal in ipairs(panel.goals) do
      if row.observation and vim.deep_equal(goal.observation, row.observation) then
        panel.selected = i
        panel.redraw()
        api.nvim_win_set_cursor(panel.win, { panel.headings[i], 0 })
        return
      end
    end
    if panel.pinned then return vim.notify('Proofline · resume before changing lines') end
    api.nvim_set_current_win(panel.source)
    if result.answer then
      if row.proof then return vim.lsp.util.show_document(row.proof, panel.encoding, { focus = true }) end
      if row.source then
        local pos = row.source.anchor or row.source.range.start
        return vim.lsp.util.show_document({ uri = row.source.uri, range = { start = pos, ['end'] = pos } },
          panel.encoding, { focus = true })
      end
      return vim.notify('Proofline · no unique position for this goal')
    end
    if row.line == 0 or not row.source then return vim.notify('Proofline · no source line reported') end
    local pos = row.source.anchor or row.source.range.start
    local line = api.nvim_buf_get_lines(result.origin.buf, pos.line, pos.line + 1, true)[1]
    api.nvim_win_set_cursor(panel.source, { pos.line + 1, vim.str_byteindex(line, panel.encoding, pos.character, true) })
    panel.target = row.observation
    api.nvim_exec_autocmds('CursorMoved', { group = 'ProoflineInfo', buffer = result.origin.buf })
  end)
end

function M.attach(panel, map)
  map('t', function() timeline(panel) end)
  map('K', function() inspect(panel) end)
  map('gd', function()
    local word = token()
    if word then explore(panel, 'definition', word) end
  end)
  map('D', function() focus.toggle(panel) end)
  map('<Space>', function()
    local row = api.nvim_win_get_cursor(panel.win)[1]
    local action = panel.branches and panel.branches[row]
    if not action or not context(panel) then return end
    action()
    panel.redraw()
    api.nvim_win_set_cursor(panel.win, { row, 0 })
  end)
  map('r', function() explore(panel, 'references') end)
  map('s', function() explore(panel, 'search') end)
  map('S', function()
    local result, selected = panel.result, panel.selected
    if not result then return end
    vim.ui.input({ prompt = 'AnTT · text, type: or conclusion: ' }, function(query)
      if query and active(panel, result) and selected == panel.selected then explore(panel, 'search', query) end
    end)
  end)
end

return M
