local function check()
  local path = assert(vim.env.RATTLE_ROOT) .. '/rattle/tests/programs/vec/app/src/main.rt'
  vim.cmd.edit(vim.fn.fnameescape(path))
  assert(vim.wait(5000, function() return vim.fn.exists(':RattleCalls') == 2 end))
  vim.api.nvim_win_set_cursor(0, {40, 8})
  local result
  vim.lsp.util.open_floating_preview = function(lines) result = table.concat(lines, '\n') end
  for cmd, expected in pairs({ RattleCheck = 'passed', RattleCalls = 'vec::impl-Vec-T::at' }) do
    result = nil
    vim.cmd(cmd)
    assert(vim.wait(10000, function() return result ~= nil end), cmd)
    print(cmd, result)
    assert(result:find(expected, 1, true), result)
  end
  local client = vim.lsp.get_clients({bufnr=0,name='rattle_lsp'})[1]
  local line = vim.api.nvim_buf_get_lines(0,46,47,false)[1]
  local col = assert(line:find('at(',1,true)) - 1
  vim.api.nvim_win_set_cursor(0,{47,col})
  local params=vim.lsp.util.make_position_params(0,client.offset_encoding)
  local hover=client:request_sync('textDocument/hover',params,5000,0)
  assert(hover.result.contents.value:find('Rattle compiler',1,true),vim.inspect(hover))
  local targets=client:request_sync('textDocument/definition',params,5000,0).result
  assert(#targets==1 and targets[1].uri:find('vec/src/lib.rt',1,true),vim.inspect(targets))
  local target=targets[1]
  assert(vim.fn.readfile(vim.uri_to_fname(target.uri))[target.range.start.line+1]:find('fn at',1,true))
  print('Typed definition',target.uri,target.range.start.line+1)
end
local ok, err = xpcall(check, debug.traceback)
if not ok then print(err); vim.cmd('cquit!') end
vim.cmd('qa!')
