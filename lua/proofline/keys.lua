local keys = {
  { 'i', 'Info', 'Toggle Infoview' },
  { 'p', 'Pin', 'Freeze or resume Infoview' },
  { 'k', 'Peek', 'Preview at cursor' },
  { 'g', 'Goals', 'Show generated goals' },
  { 'G', 'Goals!', 'Show remaining goals' },
  { ']', 'NextGoal', 'Next goal line' },
  { '[', 'PrevGoal', 'Previous goal line' },
  { 'v', 'Verify', 'Check crate theorem' },
  { 'c', 'Check', 'Check types' },
  { 'r', 'Related', 'Related declarations' },
  { 'f', 'Proof', 'Jump to proof' },
  { 'l', 'Invariant', 'Jump to loop invariant' },
  { 'a', 'Impact', 'Direct impact' },
  { 'A', 'Impact!', 'Transitive impact' },
  { 't', 'Calls', 'Call targets' },
  { 'm', 'ExpandMacro', 'Expand macro' },
  { 's', 'Status', 'Compiler status' },
  { '?', 'Keys', 'Show Proofline keys' },
}

local function attach(buf)
  local api = vim.api
  local help = { 'Proofline    ·    buffer shortcuts', '' }
  api.nvim_buf_create_user_command(buf, 'RattleKeys', function()
    vim.lsp.util.open_floating_preview(help, 'plaintext', { border = 'rounded', focus_id = 'proofline-keys' })
  end, { force = true })
  local commands = api.nvim_buf_get_commands(buf, {})
  api.nvim_buf_call(buf, function()
    for _, entry in ipairs(keys) do
      local key, command, desc = entry[1], 'Rattle' .. entry[2], entry[3]
      if commands[(command:gsub('!$', ''))] then
        local lhs = (vim.g.maplocalleader or '\\') .. key
        local rhs = '<Cmd>' .. command .. '<CR>'
        if vim.g.proofline_mappings ~= false and vim.fn.mapcheck(lhs, 'n') == '' then
          vim.keymap.set('n', '<LocalLeader>' .. key, rhs, { buffer = buf, desc = 'Proofline · ' .. desc })
        end
        local shown = vim.fn.maparg(lhs, 'n') == rhs and vim.fn.keytrans(lhs) or '—'
        help[#help + 1] = ('%-8s  %-21s  %s'):format(shown, ':' .. command, desc)
      end
    end
  end)
  vim.list_extend(help, { '', 'Gutter   ▎ pending (Warn)    ▎ generated (Info)',
    '         ▎ remaining (Error)  ▎ crate theorem (Ok)',
    'Panel    [g / ]g  select goal    Enter  expand or jump' })
end
return { attach = attach }
