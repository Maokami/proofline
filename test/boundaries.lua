local root = vim.fn.tempname()
local function check()
  vim.env.PROOFLINE_WORKSPACE = root
  vim.fn.mkdir(root .. '/src/nested', 'p')
  local function build(name)
    vim.fn.writefile({ 'rattle_library(name = "' .. name .. '")' }, root .. '/BUILD')
  end
  build('before')
  local file = root .. '/src/lib.rt'
  vim.fn.writefile({ 'fn helper() -> bool { true }', 'pub fn entry() -> bool { helper() }' }, file)
  vim.cmd.edit(vim.fn.fnameescape(file))
  local buf = vim.api.nvim_get_current_buf()
  assert(vim.wait(5000, function() return vim.fn.exists(':RattleCheck') == 2 end))
  local client = vim.lsp.get_clients({bufnr=buf, name='rattle_lsp'})[1]
  local function request(method)
    local params = { textDocument = { uri = vim.uri_from_bufnr(buf) }, position = {line=1,character=26}, action = 'check' }
    local reply = client:request_sync(method, params, 15000, buf)
    assert(reply, method)
    return vim.inspect(reply)
  end
  assert(request('proofline/inspect'):find('Compiler check passed', 1, true))
  assert(request('textDocument/hover'):find('before::helper', 1, true))
  build('after')
  assert(not request('textDocument/hover'):find('before::helper', 1, true))
  assert(request('proofline/inspect'):find('Compiler check passed', 1, true))
  assert(request('textDocument/hover'):find('after::helper', 1, true))
  for _, marker in ipairs({'BUILD', 'BUILD.bazel', 'antt-project.json'}) do
    local path = root .. '/src/nested/' .. marker
    vim.fn.writefile({}, path)
    local response = request('proofline/verify')
    assert(response:find('Nested package', 1, true), response)
    assert(not request('textDocument/hover'):find('after::helper', 1, true))
    vim.fn.delete(path)
  end
  print('Proofline rejects nested build inputs and discards stale typed hover')
end
local ok, err = xpcall(check, debug.traceback)
vim.fn.delete(root, 'rf')
if not ok then print(err); vim.cmd('cquit!') end
vim.cmd('qa!')
