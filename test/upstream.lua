local function check()
  local base = assert(vim.env.RATTLE_ROOT) .. '/rattle/'
  local function jump(path, line, word, target, name)
    vim.cmd.edit(vim.fn.fnameescape(base .. path))
    assert(vim.wait(5000, function()
      return #vim.lsp.get_clients({ bufnr = 0, name = 'rattle_lsp' }) > 0
    end))
    local text = vim.api.nvim_buf_get_lines(0, line-1, line, false)[1]
    local col = assert(text:find(word, 1, true)) - 1
    local client = vim.lsp.get_clients({ bufnr = 0, name = 'rattle_lsp' })[1]
    local reply = client:request_sync('textDocument/definition', {
      textDocument = { uri = vim.uri_from_bufnr(0) },
      position = { line = line-1, character = vim.str_utfindex(text, 'utf-16', col) },
    }, 10000, 0)
    assert(reply.result and #reply.result == 1, vim.inspect(reply))
    local hit = reply.result[1]
    local file = vim.uri_to_fname(hit.uri)
    assert(vim.endswith(file, target), file)
    local source = vim.fn.readfile(file)[hit.range.start.line+1]
    assert(source:find(name, 1, true),source)
    print(word, target, hit.range.start.line+1)
  end
  jump('tests/programs/separate/a/src/lib.rt', 26, 'larger', 'a/specs/Lib.antt', 'larger')
  jump('examples/exprc/src/expr.rt', 36, 'word', 'specs/Machine.antt', 'slot')
  jump('examples/exprc/src/expr.rt', 36, 'UnOp-eval', 'specs/Twins.antt', 'UnOp-eval')
  jump('tests/programs/separate/a/proofs/Lib.antt', 21, 'max-needs', 'a/src/lib.rt', 'fn max')
end
local ok, err = xpcall(check, debug.traceback)
if not ok then print(err); vim.cmd('cquit!') end
vim.cmd('qa!')
