local dir = vim.fs.dirname(debug.getinfo(1, 'S').source:sub(2))
if vim.g.loaded_rattle_lsp then return end
vim.g.loaded_rattle_lsp = true
if not vim.tbl_contains(vim.opt.runtimepath:get(), dir) then
  vim.opt.runtimepath:append(dir)
end
dofile(dir .. '/ftdetect/rattle-lsp.lua')

-- Both module names must share a single panel and the same pending requests.
for _, name in ipairs({ 'explore', 'focus', 'holes', 'info', 'keys', 'progress', 'scaffold', 'try', 'workbench' }) do
  package.preload['proofline.' .. name] = function() return require('sidefang.' .. name) end
end

local antt = vim.env.ANTT_BIN or vim.fn.exepath('antt')
if antt == '' then
  antt = vim.fn.stdpath('data') .. '/../rattle-lsp/target/debug/antt'
end

local function commands(buf, id)
  require('sidefang.info').attach(buf)
  local function register(name, filter)
    vim.api.nvim_buf_create_user_command(buf, name, function(opts)
      local client = vim.lsp.get_client_by_id(id)
      if not client then return end
      local enc = client.offset_encoding
      local params = vim.lsp.util.make_position_params(0, enc)
      if opts.bang then params.transitive = true end
      local method = name == 'RattleImpact' and 'proofline/impact' or 'proofline/related'
      client:request(method, params, function(err, items)
        if err then return vim.notify(err.message, vim.log.levels.ERROR) end
        if vim.api.nvim_get_current_buf() ~= buf then return end
        if filter then
          items = vim.tbl_filter(function(item) return filter[item.kind] end, items)
        end
        local function jump(item)
          if item then vim.lsp.util.show_document(item, enc, { focus = true }) end
        end
        if #items == 0 then return vim.notify('Sidefang · no matching location') end
        if #items == 1 then return jump(items[1]) end
        vim.ui.select(items, {
          prompt = 'Sidefang · ' .. name,
          format_item = function(item)
            local path = vim.uri_to_fname(item.uri)
            path = vim.fs.relpath(client.config.root_dir, path) or path
            return ('%-10s %s  %s:%d'):format(item.kind, item.label, path, item.range.start.line + 1)
          end,
        }, jump)
      end, buf)
    end, { force = true, bang = name == 'RattleImpact' })
  end
  register('RattleRelated')
  register('RattleProof', { proof = true, helper = true })
  register('RattleInvariant', { invariant = true })
  register('RattleImpact')
  if vim.bo[buf].filetype == 'rattle' then
    for name, direction in pairs({ RattleNextGoal = 1, RattlePrevGoal = -1 }) do
      vim.api.nvim_buf_create_user_command(buf, name, function()
        require('sidefang.progress').jump(buf, direction)
      end, { force = true })
    end
    vim.api.nvim_buf_create_user_command(buf, 'RattleVerify', function()
      local client = vim.lsp.get_client_by_id(id)
      if client then require('sidefang.progress').verify(buf, client) end
    end, { force = true })
  end
  for command, action in pairs({ RattleStatus = 'status', RattleCheck = 'check', RattleExpandMacro = 'expand', RattleCalls = 'calls' }) do
    vim.api.nvim_buf_create_user_command(buf, command, function()
      local client = vim.lsp.get_client_by_id(id)
      if not client then return end
      local params = vim.lsp.util.make_position_params(0, client.offset_encoding)
      params.action = action
      client:request('proofline/inspect', params, function(err, result)
        if err then return vim.notify(err.message, vim.log.levels.ERROR) end
        if vim.api.nvim_get_current_buf() ~= buf then return end
        vim.lsp.util.open_floating_preview(vim.split(result, '\n'), 'rattle', { border = 'rounded' })
      end, buf)
    end, { force = true })
  end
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
      return vim.lsp.start({
        name = name,
        cmd = cmd,
        root_dir = root,
        cmd_cwd = root,
        cmd_env = name == 'rattle_lsp' and vim.fn.executable(antt) == 1 and { ANTT_BIN = antt } or nil,
        init_options = opts,
        capabilities = has_cmp and cmp.capabilities() or nil,
        on_attach = function(client, buffer)
          if ok and config.on_attach then config.on_attach(client, buffer) end
          if name == 'rattle_lsp' then commands(buffer, client.id) end
          if name == 'antt' then require('sidefang.info').attach(buffer) end
          if name ~= 'antt_symbols' then require('sidefang.keys').attach(buffer) end
        end,
      }, { bufnr = buf })
    end
    if native then start('antt', { antt, 'lsp' }) end
    start(native and 'antt_symbols' or 'rattle_lsp',
      { 'node', dir .. '/dist/server.js' }, { companion = native })
  end,
})
