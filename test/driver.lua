local root = vim.fn.tempname()
local function check()
  vim.fn.mkdir(root .. '/src', 'p')
  vim.fn.writefile({}, root .. '/BUILD.bazel')
  local path = root .. '/src/lib.rt'
  vim.fn.writefile({ 'pub fn run() -> bool { true }' }, path)
  vim.cmd.edit(vim.fn.fnameescape(path))
  assert(vim.wait(10000, function()
    return #vim.lsp.get_clients({ bufnr = 0, name = 'rattle_lsp' }) > 0
  end))
  local seen
  vim.lsp.util.open_floating_preview = function(lines) seen = table.concat(lines, '\n') end
  local function expect(command, fragment)
    seen = nil
    vim.cmd(command)
    assert(vim.wait(15000, function() return seen ~= nil end), command)
    assert(seen:find(fragment, 1, true), seen)
    print(command, seen)
  end
  local function replace(lines)
    vim.api.nvim_buf_set_lines(0, 0, -1, false, lines)
    vim.api.nvim_win_set_cursor(0, { #lines, 7 })
  end
  expect('RattleStatus', 'configured')
  expect('RattleCheck', 'passed')
  expect('RattleStatus', 'driver process running')
  replace({ 'pub fn run() -> bool { 1 }' })
  expect('RattleCheck', 'failed')
  assert(vim.wait(3000, function()
    local error = vim.diagnostic.get(0)[1]
    return error and error.source == 'rattle' and error.col == 23
  end), vim.inspect(vim.diagnostic.get(0)))
  replace({ 'fn helper() -> bool { true }', 'pub fn run() -> bool { helper() }' })
  expect('RattleCalls', 'app::helper')
  assert(#vim.diagnostic.get(0) == 0)
  replace({ '#[macro_export] macro_rules! yes { () => { true }; }',
    'pub fn run() -> bool { crate::yes!() }' })
  expect('RattleExpandMacro', 'true')
  vim.fn.writefile({ 'pub fn value() -> bool { true }' }, root .. '/src/helper.rt')
  replace({ 'mod helper;', 'use crate::helper::value as renamed;', 'pub fn run() -> bool { renamed() }' })
  expect('RattleCheck', 'passed')
  local client = vim.lsp.get_clients({ bufnr = 0, name = 'rattle_lsp' })[1]
  vim.api.nvim_win_set_cursor(0, { 3, 24 })
  local params = vim.lsp.util.make_position_params(0, client.offset_encoding)
  local targets = client:request_sync('textDocument/definition', params, 5000, 0).result
  assert(#targets == 1 and targets[1].uri:find('src/helper.rt', 1, true), vim.inspect(targets))
  local hover = client:request_sync('textDocument/hover', params, 5000, 0).result
  assert(hover.contents.value:find('app::helper::value', 1, true))
end
local ok, err = xpcall(check, debug.traceback)
vim.fn.delete(root, 'rf')
if not ok then print(err); vim.cmd('cquit!') end
vim.cmd('qa!')
