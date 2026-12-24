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

  local function at_call(line, text)
    local code = vim.api.nvim_buf_get_lines(0, line - 1, line, false)[1]
    vim.api.nvim_win_set_cursor(0, { line, assert(code:find(text, 1, true)) - 1 })
    return vim.lsp.util.make_position_params(0, client.offset_encoding)
  end
  local function request(method, position)
    local reply = client:request_sync('textDocument/' .. method, position, 5000, 0)
    assert(reply and not reply.err, vim.inspect(reply))
    return reply.result
  end
  local mixed = 'pub fn run() -> bool { renamed() && crate::helper::value() && value() }'
  replace({ 'mod helper;', 'use crate::helper::value as renamed;', 'pub fn value() -> bool { false }', mixed })
  expect('RattleCheck', 'passed')
  local renamed, qualified = at_call(4, 'renamed()'), at_call(4, 'value()')
  for _, cursor in ipairs({ renamed, qualified }) do
    cursor.context = { includeDeclaration = false }
    local uses = request('references', cursor)
    assert(#uses == 2 and vim.deep_equal(uses[1].range.start, renamed.position)
      and vim.deep_equal(uses[2].range.start, qualified.position), vim.inspect(uses))
    cursor.context.includeDeclaration = true
    local all = request('references', cursor)
    assert(#all == 3 and all[1].uri:find('src/helper.rt', 1, true), vim.inspect(all))
  end

  if vim.env.PROOFLINE_STDLIB or vim.env.SIDEFANG_STDLIB then
    replace({ 'pub fn new() -> bool { false }', 'pub fn xs() -> Vec<u8> { Vec::new() }' })
    expect('RattleCheck', 'passed')
    local call = at_call(2, 'new(')
    local info = request('hover', call)
    assert(info.contents.value:find('alloc::vec::impl-Vec-T::new', 1, true), vim.inspect(info))
    local results = request('definition', call)
    assert(#results == 0, 'Vec::new resolved to a local namesake: ' .. vim.inspect(results))
    call.context = { includeDeclaration = true }
    local refs = request('references', call)
    assert(#refs == 0, vim.inspect(refs))
  end

  replace({
    'pub mod a { pub fn value() -> bool { true } }',
    'pub mod b { pub fn value() -> bool { false } }',
    '#[macro_export] macro_rules! both { ($f:ident()) => { crate::a::$f() && crate::b::$f() }; }',
    'pub fn run() -> bool { crate::both!(value()) }',
  })
  expect('RattleCalls', 'app::a::value')
  assert(seen:find('app::b::value', 1, true), seen)
  local ambiguous = at_call(4, 'value()')
  assert(#request('definition', ambiguous) == 0)
  ambiguous.context = { includeDeclaration = true }
  assert(#request('references', ambiguous) == 0)
  local hover_result = request('hover', ambiguous)
  assert(hover_result == nil or hover_result == vim.NIL, vim.inspect(hover_result))

  replace({
    'pub fn value() -> bool { true }',
    '#[macro_export] macro_rules! twice { ($e:expr) => { $e && $e }; }',
    'pub fn run() -> bool { crate::twice!(value()) }',
  })
  expect('RattleCheck', 'passed')
  local repeated = at_call(3, 'value()')
  local info = request('hover', repeated)
  assert(info.contents.value:find('Rattle compiler · app::value', 1, true), vim.inspect(info))
  repeated.context = { includeDeclaration = false }
  assert(#request('references', repeated) == 1)

  replace({ 'pub fn f(x: bool) -> bool { x }', 'pub fn run(f: fn() -> bool) -> bool { crate::f(f()) }' })
  local indirect = at_call(2, 'f()')
  assert(vim.wait(3000, function()
    local symbols = request('documentSymbol', indirect)
    return symbols[1] and symbols[1].name == 'f'
  end))
  local function check_binding()
    local refs = request('definition', indirect)
    assert(#refs == 1 and refs[1].range.start.line == 1 and refs[1].range.start.character == 11, vim.inspect(refs))
  end
  check_binding()
  expect('RattleCheck', 'passed')
  check_binding()
  local direct = request('definition', at_call(2, 'f(f()'))
  assert(#direct == 1 and direct[1].range.start.line == 0, vim.inspect(direct))
end
local ok, err = xpcall(check, debug.traceback)
vim.fn.delete(root, 'rf')
if not ok then print(err); vim.cmd('cquit!') end
vim.cmd('qa!')
