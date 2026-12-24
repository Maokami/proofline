local api = vim.api
local root = vim.fn.tempname()
local function check()
  vim.env.PROOFLINE_WORKSPACE = root
  local tool = root .. '/tool'
  vim.env.PROOFLINE_DRIVER, vim.env.PROOFLINE_TOOLCHAIN = nil, tool
  vim.fn.mkdir(tool .. '/bin', 'p')
  vim.fn.mkdir(tool .. '/toolchain/steps', 'p')
  vim.fn.mkdir(tool .. '/toolchain/root/bazel-out', 'p')
  vim.fn.writefile({ '--logic-hashes', 'bazel-out/logic.hashes' }, tool .. '/toolchain/steps/theorem.args')
  vim.fn.mkdir(root .. '/src', 'p')
  vim.fn.mkdir(root .. '/proofs', 'p')
  vim.fn.writefile({ 'rattle_library(name = "app")' }, root .. '/BUILD')
  vim.fn.writefile({ 'pub fn f() {}' }, root .. '/src/lib.rt')
  local path = root .. '/proofs/Lib.antt'
  vim.fn.writefile({ 'pub f : f-needs', 'f = record { returns = ?goal; }' }, path)
  vim.cmd.edit(vim.fn.fnameescape(root .. '/src/lib.rt'))
  local main = api.nvim_get_current_buf()
  assert(vim.wait(5000, function() return vim.fn.exists(':RattleGoals') == 2 end))
  local client = vim.lsp.get_clients({ bufnr = main, name = 'rattle_lsp' })[1]
  local function query(buf)
    local reply = client:request_sync('proofline/goals', {
      textDocument = { uri = vim.uri_from_bufnr(buf) }, position = { line = 0, character = 0 },
    }, 5000, buf)
    assert(reply and reply.result and reply.result.revision, vim.inspect(reply))
    return reply.result.revision
  end
  local before = query(main)
  local proof = vim.fn.bufadd(path)
  vim.fn.bufload(proof)
  assert(vim.wait(5000, function() return client.attached_buffers[proof] end))
  assert(query(proof) == before and query(main) == before, 'opening the same bytes changed a pinned revision')
  api.nvim_buf_set_lines(proof, 1, 2, true, { 'f = record { returns = ?other; }' })
  local changed = query(proof)
  assert(changed > before and query(main) == changed, 'actual edit kept an old revision')
  api.nvim_buf_set_lines(proof, 1, 2, true, { 'f = record { returns = ?goal; }' })
  assert(query(proof) > changed, 'restoring text reused a previous revision')
  local function rejectOld(before)
    local reply = client:request_sync('proofline/verify', {
      textDocument = { uri = vim.uri_from_bufnr(main) }, revision = before,
    }, 5000, main)
    assert(reply and reply.result and reply.result.stale and not reply.result.verified, vim.inspect(reply))
    local next_revision = query(main)
    assert(next_revision > before and next_revision == query(proof), 'unstable compiler revision')
  end
  for _, file in ipairs({ '/bin/rattle', '/toolchain/root/bazel-out/logic.hashes' }) do
    local old = query(main)
    vim.fn.writefile({ 'new toolchain input' }, tool .. file)
    rejectOld(old)
    old = query(main)
    vim.fn.writefile({ 'changed again' }, tool .. file)
    rejectOld(old)
  end
  print('Proofline tracks source, compiler and logic changes across file opens')
end
local ok, err = xpcall(check, debug.traceback)
vim.fn.delete(root, 'rf')
if not ok then print(err); vim.cmd('cquit!') end
vim.cmd('qa!')
