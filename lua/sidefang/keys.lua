local api = vim.api
local enabled = require('sidefang.enabled')
local groups = {
  { 'Start here',
    { '?', 'Keys', 'Show this cheat sheet' },
    { '<Space>', 'Menu', 'Choose an action' },
    { 'o', 'Focus', 'Open or focus Infoview' },
    { 'i', 'Info', 'Toggle Infoview' },
    { 'p', 'Pin', 'Freeze or resume Infoview' },
    { 'k', 'Peek', 'Preview at cursor' },
  },
  { 'Proof goals',
    { 'w', 'Workbench', 'Pair implementation and proof' },
    { 'g', 'Goals', 'Show generated goals' },
    { 'G', 'Goals!', 'Show remaining goals' },
    { 'T', 'Try', 'Preview a proof term at a hole' },
    { 'L', 'Suggest', 'Preview a local or helper at a hole' },
    { 'n', 'NextHole', 'Next reported proof hole' },
    { 'N', 'PrevHole', 'Previous reported proof hole' },
    { ']', 'NextGoal', 'Next goal line' },
    { '[', 'PrevGoal', 'Previous goal line' },
    { 'v', 'Verify', 'Check crate theorem' },
  },
  { 'Navigate',
    { 'r', 'Related', 'Related declarations' },
    { 'f', 'Proof', 'Jump to proof' },
    { 'l', 'Invariant', 'Jump to loop invariant' },
    { 'a', 'Impact', 'Direct impact' },
    { 'A', 'Impact!', 'Transitive impact' },
    { 'R', 'Revisit', 'Trace proofs from a precondition or invariant' },
  },
  { 'Compiler',
    { 'c', 'Check', 'Check types' },
    { 't', 'Calls', 'Call targets' },
    { 'm', 'ExpandMacro', 'Expand macro' },
    { 's', 'Status', 'Compiler status' },
  },
}

local panel = {
  { '<CR>', 'Expand, collapse or jump' },
  { ']g', 'Next goal' }, { '[g', 'Previous goal' },
  { ']h', 'Next reported proof hole' }, { '[h', 'Previous reported proof hole' },
  { 'd', 'Compare selected goal with others / clear' },
  { 't', 'Goal timeline in source order' },
  { 'r', 'Proof source references' },
  { 'D', 'Toggle source dependencies or close the trace' },
  { 'E', 'Request a trace for the selected answer' },
  { 'O', 'Inspect an experimental compiler origin' },
  { '<Space>', 'Expand or collapse a dependency branch' },
  { 'v', 'Verify the paired crate from its open entry point' },
  { 'K', 'Inspect a term in the selected goal' },
  { 'gd', 'Find AnTT declarations by name' },
  { 's', 'Search by goal' }, { 'S', 'Search by text, type: or conclusion:' },
  { 'p', 'Pin or resume' }, { '<Tab>', 'Return to source' },
  { 'q', 'Close panel' }, { '?', 'Show panel keys' },
}

local function panelKeys(buf)
  local labels = {}
  for _, entry in ipairs(panel) do labels[entry[1]] = entry[2] end
  local function map(key, callback)
    vim.keymap.set('n', key, callback, { buffer = buf, desc = 'Sidefang · ' .. assert(labels[key]) })
  end
  map('?', function()
    local lines = { 'Sidefang · Infoview', '' }
    for _, entry in ipairs(panel) do lines[#lines + 1] = ('%-7s %s'):format(entry[1], entry[2]) end
    vim.lsp.util.open_floating_preview(lines, 'plaintext', { border = 'rounded', focus_id = 'sidefang-panel-keys' })
  end)
  return map
end

local function attach(buf)
  local actions = {}
  local function format(item)
    local shown = vim.fn.maparg(item.lhs, 'n') == item.rhs and item.lhs or '—'
    return ('%-10s %-20s %s'):format(shown, ':' .. item.command, item.desc)
  end
  api.nvim_buf_create_user_command(buf, 'RattleKeys', function()
    local lines, group = { 'Sidefang · source keys    — = unbound' }
    for _, item in ipairs(actions) do
      if group ~= item.group then
        group = item.group
        vim.list_extend(lines, { '', group })
      end
      lines[#lines + 1] = format(item)
    end
    vim.list_extend(lines, { '', 'Infoview   ? help    Tab source    q close',
      'Gutter     Warn pending    Info generated',
      '           Error remaining    Ok crate theorem' })
    vim.lsp.util.open_floating_preview(lines, 'plaintext', { border = 'rounded', focus_id = 'sidefang-keys' })
  end, { force = true })
  api.nvim_buf_create_user_command(buf, 'RattleMenu', function()
    local win = api.nvim_get_current_win()
    vim.ui.select(vim.tbl_filter(function(a) return a.command ~= 'RattleMenu' end, actions),
      { prompt = 'Sidefang · choose an action', format_item = format }, function(item)
        if item and api.nvim_win_is_valid(win) and api.nvim_win_get_buf(win) == buf then
          api.nvim_set_current_win(win)
          vim.cmd(item.command)
        end
      end)
  end, { force = true })
  local commands = api.nvim_buf_get_commands(buf, {})
  api.nvim_buf_call(buf, function()
    local leader = vim.g.maplocalleader or '\\'
    if leader ~= '\\' then leader = vim.fn.keytrans(leader) end
    for _, group in ipairs(groups) do
      for i = 2, #group do
        local key, name, desc = unpack(group[i])
        local command = 'Rattle' .. name
        if commands[(command:gsub('!$', ''))] then
          local lhs, rhs = leader .. key, '<Cmd>' .. command .. '<CR>'
          if enabled('mappings') and vim.fn.mapcheck(lhs, 'n') == '' then
            vim.keymap.set('n', '<LocalLeader>' .. key, rhs, { buffer = buf, desc = 'Sidefang · ' .. desc })
          end
          actions[#actions + 1] = { group = group[1], lhs = lhs, rhs = rhs, command = command, desc = desc }
        end
      end
    end
  end)
end

return { attach = attach, panel = panelKeys }
