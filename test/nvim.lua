local function inspectTerms()
  local actions, requested, preview = {}, {}, nil
  local window, buffer = vim.api.nvim_get_current_win(), vim.api.nvim_get_current_buf()
  local client = { request = function(_, _, params) table.insert(requested, params.query); return true end }
  local panel = {
    source = window, win = window, buf = buffer, selected = 1,
    goals = { { name = 'goal', facts = { 'args : { x : ℕ; }' }, given = {} } },
    result = { origin = { buf = buffer, client = client, params = {} } },
  }
  require('sidefang.explore').attach(panel, function(key, action) actions[key] = action end)
  local original = vim.lsp.util.open_floating_preview
  vim.lsp.util.open_floating_preview = function(lines) preview = lines[2] end
  local function inspect(value, key)
    vim.api.nvim_buf_set_lines(buffer, 0, -1, false, { value })
    panel.result.origin.tick = vim.api.nvim_buf_get_changedtick(buffer)
    vim.api.nvim_win_set_cursor(window, { 1, (value:find('args', 1, true) or 1) - 1 })
    preview = nil
    actions[key]()
  end
  inspect('foo?', 'gd')
  inspect("foo'", 'gd')
  inspect('foo…', 'gd')
  assert(vim.deep_equal(requested, { 'foo?', "foo'" }))
  inspect('⟦args.x < 200⟧', 'K')
  assert(preview == 'args : { x : ℕ; }')
  inspect('known.args.x', 'K')
  assert(preview == 'args : { x : ℕ; }')
  vim.lsp.util.open_floating_preview = original
  vim.cmd('enew!')
end

local function check()
  local tmp = vim.fn.tempname() .. ' language tools'
  local function write(file, lines)
    local path = tmp .. '/' .. file
    vim.fn.mkdir(vim.fs.dirname(path), 'p')
    vim.fn.writefile(lines, path)
    return path
  end
  local function edit(path, name)
    vim.cmd.edit(vim.fn.fnameescape(path))
    local b = vim.api.nvim_get_current_buf()
    local client
    assert(vim.wait(10000, function()
      client = vim.lsp.get_clients({ bufnr = b, name = name })[1]
      return client and client.initialized
    end), 'missing client ' .. name)
    return function(method, line, col, extra)
      local params = { textDocument = { uri = vim.uri_from_bufnr(b) },
        position = { line = line or 0, character = col or 0 },
        context = { includeDeclaration = true }, options = { tabSize = 2, insertSpaces = true } }
      local route = method:find('/', 1, true) and method or 'textDocument/' .. method
      local response, err = client:request_sync(route, vim.tbl_extend('force', params, extra or {}), 15000, b)
      assert(response, err)
      assert(not response.err, vim.inspect(response.err))
      return response.result
    end, b
  end
  local function has(items, label)
    for _, item in ipairs(items) do if item.label == label then return true end end
  end
  local function diagnostic(buf, yes)
    assert(vim.wait(10000, function()
      return (#vim.diagnostic.get(buf) > 0) == yes
    end), vim.inspect(vim.diagnostic.get(buf)))
  end
  vim.o.hidden = true
  write('BUILD.bazel', {})
  local spec = write('specs/Lib.antt', { 'abbrev pub same : ℕ → ℕ', 'same x = x' })
  local src = write('src/lib.rt', { 'pub fn id(x: u8) -> u8', '    ensures { result ≡ specs.same x }', '{ x }' })
  local answers = write('proofs/Lib.antt', { 'pub id : id-needs', 'id = record {', '  returns = λ known. refl', '}' })
  local function picker(command, expected)
    local old, found = vim.ui.select
    vim.ui.select = function(items, opts, cb)
      found = has(items, expected) and opts.format_item(items[1]) ~= ''
      cb(nil)
    end
    vim.cmd(command)
    vim.wait(3000, function() return found ~= nil end)
    vim.ui.select = old
    assert(found, command .. ' missing ' .. expected)
  end
  local function shortcuts()
    local api = vim.api
    local source = api.nvim_get_current_win()
    local leader = vim.g.maplocalleader or '\\'
    local select, preview = vim.ui.select, vim.lsp.util.open_floating_preview
    local shown, chosen
    vim.lsp.util.open_floating_preview = function(lines) shown = table.concat(lines, '\n') end
    vim.ui.select = function(items, opts, choose)
      for _, item in ipairs(items) do
        assert(item.command ~= 'RattleMenu')
        if item.command == 'RattleFocus' then
          chosen = opts.format_item(item)
          choose(item)
          return
        end
      end
    end
    api.nvim_feedkeys(leader .. '?', 'x', false)
    assert(shown and shown:find(':RattleGoals!', 1, true) and shown:find('<Space>', 1, true), shown)
    api.nvim_feedkeys(leader .. ' ', 'x', false)
    assert(chosen and chosen:find(':RattleFocus') and vim.bo.filetype == 'sidefang')
    local panel = api.nvim_get_current_win()
    api.nvim_feedkeys(vim.keycode('<Tab>'), 'x', false)
    assert(api.nvim_get_current_win() == source)
    api.nvim_feedkeys(leader .. 'o', 'x', false)
    assert(api.nvim_get_current_win() == panel)
    api.nvim_feedkeys('?', 'x', false)
    for _, key in ipairs({ 'gd', 'K', 'S', 't', 'd', 'r', '<Tab>' }) do
      local desc = vim.fn.maparg(key, 'n', false, true).desc
      assert(desc and shown:find(desc:gsub('^Sidefang · ', ''), 1, true), key)
    end
    api.nvim_feedkeys('q', 'x', false)
    assert(api.nvim_get_current_win() == source)
    local buf = api.nvim_create_buf(false, true)
    local old, enabled = vim.g.maplocalleader, vim.g.sidefang_mappings
    vim.g.maplocalleader = ','
    api.nvim_buf_call(buf, function()
      vim.keymap.set('n', ',?', '<Nop>', { buffer = buf })
      require('sidefang.keys').attach(buf)
      assert(vim.fn.maparg(',?', 'n') == '<Nop>')
      assert(vim.fn.maparg(',<Space>', 'n'):find('RattleMenu'))
      vim.cmd.RattleKeys()
      assert(shown:find('—%s+:RattleKeys') and not shown:find('RattleGoals'))
    end)
    api.nvim_buf_delete(buf, { force = true })
    vim.g.sidefang_mappings = false
    buf = api.nvim_create_buf(false, true)
    api.nvim_buf_call(buf, function()
      require('sidefang.keys').attach(buf)
      assert(vim.fn.maparg(',?', 'n') == '' and vim.fn.maparg(',<Space>', 'n') == '')
      vim.cmd.RattleKeys()
      assert(shown:find('—%s+:RattleMenu'))
    end)
    api.nvim_buf_delete(buf, { force = true })
    vim.g.maplocalleader, vim.g.sidefang_mappings = old, enabled
    vim.ui.select, vim.lsp.util.open_floating_preview = select, preview
  end
  local rt, rb = edit(src, 'rattle_lsp')
  assert(vim.bo.filetype == 'rattle')
  shortcuts()
  assert(rt('documentSymbol')[1].name == 'id')
  local stale = rt('proofline/verify', 0, 7, { revision = -1 })
  assert(stale.stale and stale.verified == false, vim.inspect(stale))
  assert(rt('proofline/suggestions').status == 'Open a Rattle proof answer')
  assert(vim.uri_to_fname(rt('definition', 1, 30)[1].uri) == vim.uv.fs_realpath(spec))
  assert(rt('hover', 1, 30).contents.value:find('ℕ'))
  assert(has(rt('completion', 1, 29), 'same'))
  assert(#rt('references', 1, 30) == 3)
  picker('RattleRelated', 'specs.same')
  picker('RattleProof', 'returns')
  local nested = edit(write('src/nested.rt', {
    'fn shadow(x: u8) -> u8 {',
    '  { let x = x; use_it(x); }',
    '  x',
    '}',
  }), 'rattle_lsp')
  assert(nested('definition', 1, 12)[1].range.start.line == 0)
  assert(nested('definition', 1, 22)[1].range.start.line == 1)
  assert(nested('definition', 2, 2)[1].range.start.line == 0)
  assert(#nested('references', 0, 10) == 3)
  assert(#nested('references', 1, 8) == 2)
  local answer = edit(answers, 'rattle_lsp')
  assert(answer('definition', 0, 10)[1].range.start.line == 0)
  assert(answer('hover', 0, 10).contents.value:find('fn id'))
  local body = '  returns = λ known. let arg : T = known.x in (λ known. ar'
  vim.api.nvim_buf_set_lines(0, 2, 3, false, { body .. ');' })
  local locals = answer('completion', 2, vim.str_utfindex(body, 'utf-16'))
  assert(locals[1].label == 'arg' and locals[1].detail == 'Local let : T', vim.inspect(locals[1]))
  local use = body:sub(1, -3) .. 'arg'
  vim.api.nvim_buf_set_lines(0, 2, 3, false, { use .. ');' })
  assert(answer('hover', 2, vim.str_utfindex(use, 'utf-16') - 1).contents.value:find('local let · arg : T', 1, true))
  vim.api.nvim_buf_set_lines(0, 2, 3, false, { '  returns = λ known. refl' })
  local proof, pb = edit(spec, 'rattle_lsp')
  assert(vim.bo.filetype == 'antt')
  vim.api.nvim_win_set_cursor(0, {1, 12})
  picker('RattleImpact', 'returns')
  assert(proof('definition', 1, 1)[1].range.start.line == 0)
  assert(has(proof('completion', 1, 9), 'omega'))
  vim.api.nvim_buf_set_lines(pb, 0, 0, false, { '-- 😀' })
  assert(vim.wait(3000, function() return rt('definition', 1, 30)[1].range.start.line == 1 end))
  vim.api.nvim_buf_set_lines(rb, 2, 3, false, { '{ x ' })
  diagnostic(rb, true)
  assert(type(vim.diagnostic.get(rb)[1].message) == 'string')
  vim.api.nvim_buf_set_lines(rb, 2, 3, false, { '{ x }' })
  diagnostic(rb, false)
  write('labels/BUILD.bazel', {})
  local labeled = write('labels/src/lib.rt', {
    'fn walk(flag: bool) {',
    "    'outer: while flag { break; }",
    "    'inner: while flag { break; }",
    '}',
    'fn missing() {}',
  })
  local obligations = edit(write('labels/proofs/Lib.antt', {
    'pub walk : walk-needs',
    'walk = record {',
    '  outer-init = λ known. refl;',
    '  outer-preserved = λ known. refl;',
    '  outer-smaller = λ known. refl;',
    '}',
    'pub invariants : walk-given',
    'invariants = record {',
    '  outer-measure = λ now. 0;',
    '  missing-measure = λ now. 0;',
    '}',
  }), 'rattle_lsp')
  for _, line in ipairs({ 2, 3, 4, 8 }) do
    local hits = obligations('definition', line, 3)
    assert(#hits == 1 and vim.uri_to_fname(hits[1].uri) == vim.uv.fs_realpath(labeled), vim.inspect(hits))
    assert(hits[1].range.start.line == 1 and hits[1].range.start.character == 4)
    assert(obligations('hover', line, 3).contents.value:find("'outer: while flag", 1, true))
  end
  assert(#obligations('definition', 9, 3) == 0)
  write('aliases/BUILD.bazel', {})
  write('aliases/specs/Lib.antt', { 'pub slot : ℕ' })
  write('aliases/specs/Other.antt', { 'pub slot : ℕ' })
  local aliases = write('aliases/src/lib.rt', {
    'ghost { from Rattle.demo.specs.Lib use slot as word };',
    'ghost { from Rattle.demo.specs.Other use slot };',
    'fn check() ensures { word ≡ slot } {}',
  })
  local alias = edit(aliases, 'rattle_lsp')
  local uses = alias('references', 2, 22)
  local count = 0
  for _, use in ipairs(uses) do
    if use.range.start.line == 2 then
      assert(use.range.start.character == 21, vim.inspect(use))
      count = count + 1
    end
  end
  assert(count == 1, vim.inspect(uses))
  print('Rattle and embedded AnTT passed')
  if vim.env.TEST_ANTT == '1' then
    write('demo/antt-project.json', { '{"name":"demo"}' })
    local lib = write('demo/src/Lib.antt', { 'data Bit : Type 0 where', '  off : Bit', '  on : Bit', '', 'flip : Bit → Bit', 'flip off = on', 'flip on = off' })
    local native, nb = edit(lib, 'antt')
    local extra = edit(lib, 'antt_symbols')
    assert(has(extra('completion', 4, 1), 'flip'))
    assert(native('hover', 4, 8).contents)
    local target = native('definition', 4, 8)
    assert((target[1] or target).range.start.line == 0)
    assert(#native('semanticTokens/full').data > 0)
    assert(type(native('formatting')) == 'table')
    diagnostic(nb, false)
    vim.api.nvim_buf_set_lines(nb, 6, 7, false, { 'flip on = ?goal' })
    diagnostic(nb, true)
    assert(vim.diagnostic.get(nb)[1].message:find('⊢ Bit', 1, true))
    vim.api.nvim_win_set_cursor(0, { 7, 11 })
    vim.cmd.RattleInfo()
    local function contains(text)
      for _, win in ipairs(vim.api.nvim_tabpage_list_wins(0)) do
        local buf = vim.api.nvim_win_get_buf(win)
        if vim.bo[buf].filetype == 'sidefang' then
          return table.concat(vim.api.nvim_buf_get_lines(buf, 0, -1, false), '\n'):find(text, 1, true)
        end
      end
    end
    assert(contains('⊢ Bit'))
    vim.api.nvim_buf_set_lines(nb, 6, 7, false, { 'flip on = off' })
    diagnostic(nb, false)
    assert(vim.wait(3000, function() return contains('No checker diagnostic') ~= nil end))
    vim.cmd.RattleInfo()
    vim.api.nvim_buf_set_lines(nb, 6, 7, false, { 'flip on = Bit' })
    diagnostic(nb, true)
    local failure = vim.diagnostic.get(nb)[1]
    print(failure.code, failure.message:sub(1,120))
    assert(failure.code == 'TypeMismatch' and failure.severity == vim.diagnostic.severity.ERROR)
    vim.api.nvim_buf_set_lines(nb, 6, 7, false, { 'flip on = off' })
    diagnostic(nb, false)
    print('Native AnTT passed')
  end
  vim.cmd('enew!')
  inspectTerms()
  vim.fn.delete(tmp, 'rf')
end
local ok, err = xpcall(check, debug.traceback)
if not ok then print(err); vim.cmd('cquit!') end
vim.cmd('qa!')
