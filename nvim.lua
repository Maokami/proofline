local dir = vim.fs.dirname(debug.getinfo(1, 'S').source:sub(2))
if vim.g.loaded_rattle_lsp then return end
vim.g.loaded_rattle_lsp = true
if not vim.tbl_contains(vim.opt.runtimepath:get(), dir) then
  vim.opt.runtimepath:append(dir)
end
dofile(dir .. '/ftdetect/rattle-lsp.lua')

local antt = vim.env.ANTT_BIN or vim.fn.exepath('antt')
if antt == '' then
  antt = vim.fn.stdpath('data') .. '/../rattle-lsp/target/debug/antt'
end

local group = vim.api.nvim_create_augroup('RattleLanguageTools', { clear = true })
vim.api.nvim_create_autocmd('FileType', {
  group = group,
  pattern = { 'rattle', 'antt' },
  callback = function(event)
    local buf = event.buf
    local path = vim.api.nvim_buf_get_name(buf)
    if path == '' or vim.bo[buf].buftype ~= '' then return end
    local root = vim.fs.root(buf, { 'antt-project.json', 'BUILD.bazel', 'BUILD' })
      or vim.fs.dirname(path)
    local native = vim.bo[buf].filetype == 'antt'
      and vim.fn.filereadable(root .. '/antt-project.json') == 1
      and vim.fn.executable(antt) == 1
    local ok, config = pcall(require, 'config.lsp')
    local has_cmp, cmp = pcall(require, 'config.completion')
    local function start(name, cmd, opts)
      vim.lsp.start({
        name = name,
        cmd = cmd,
        root_dir = root,
        cmd_cwd = root,
        init_options = opts,
        capabilities = has_cmp and cmp.capabilities() or nil,
        on_attach = ok and config.on_attach or nil,
      }, { bufnr = buf })
    end
    if native then start('antt', { antt, 'lsp' }) end
    start(native and 'antt_symbols' or 'rattle_lsp',
      { 'node', dir .. '/server.js' }, { companion = native })
  end,
})
