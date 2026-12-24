-- Run explicitly with the pinned vec checkout, driver, workspace and toolchain.
local api, clock = vim.api, vim.uv.hrtime

local function run()
  local path = assert(vim.env.RATTLE_ROOT) .. '/rattle/tests/programs/vec/app/src/main.rt'
  vim.cmd.edit(vim.fn.fnameescape(path))
  assert(vim.wait(8000, function() return vim.fn.exists(':RattleGoals') == 2 end))
  local source, buf = api.nvim_get_current_win(), api.nvim_get_current_buf()
  local labels = { [47] = 'overflow_add-total', [48] = 'overflow_add-index' }
  local function move(line)
    local text = api.nvim_buf_get_lines(buf, line - 1, line, false)[1]
    api.nvim_win_set_cursor(source, { line, assert(text:find('+=', 1, true)) - 1 })
    api.nvim_exec_autocmds('CursorMoved', { group = 'ProoflineInfo', buffer = buf })
  end
  move(47)
  vim.cmd.RattleGoals()
  local panel = require('proofline.info').panel()
  local function rendered(line)
    local step = panel.result and panel.result.selectedStep
    if not step or step.label ~= labels[line] then return false end
    local text = table.concat(api.nvim_buf_get_lines(panel.buf, 0, -1, false), '\n')
    return text:find('▾ Goal ' .. step.label, 1, true) ~= nil
  end
  assert(vim.wait(120000, function() return rendered(47) end), panel.result.status)
  vim.wait(300)
  local client = panel.result.origin.client
  local request, calls, hold, release = client.request, 0
  function client:request(method, params, callback, target)
    if method ~= 'proofline/goals' then return request(self, method, params, callback, target) end
    calls = calls + 1
    if hold then
      hold = false
      return request(self, method, params, function(err, reply)
        release = function() callback(err, reply) end
      end, target)
    end
    return request(self, method, params, callback, target)
  end

  local samples = {}
  for i = 1, 30 do
    local line = i % 2 == 1 and 48 or 47
    local start = clock()
    move(line)
    assert(vim.wait(5000, function() return rendered(line) end, 1), panel.result.status)
    samples[i] = (clock() - start) / 1e6
    assert(panel.result.reused and panel.result.driver == 'reused', 'expected a warm trial and driver')
  end
  assert(calls == #samples, calls)
  table.sort(samples)
  print(('warm cursor to selected goal, n=%d median=%.1f p95=%.1f max=%.1f ms'):format(
    #samples, (samples[15] + samples[16]) / 2, samples[29], samples[30]))

  local before = calls
  for i = 1, 15 do
    move(i % 2 == 1 and 48 or 47)
    vim.wait(4)
  end
  assert(vim.wait(5000, function() return rendered(48) end, 1))
  assert(calls == before + 1, 'burst produced ' .. (calls - before) .. ' requests')

  -- Delay a genuine older response until the newer cursor location has rendered.
  hold = true
  move(47)
  assert(vim.wait(5000, function() return release ~= nil end, 1))
  move(48)
  assert(vim.wait(5000, function() return calls == before + 3 and rendered(48) end, 1))
  release()
  assert(rendered(48), 'superseded response overwrote the selected step')

  for _, event in ipairs({ 'DiagnosticChanged', 'TextChanged' }) do
    before = calls
    api.nvim_exec_autocmds(event, { group = 'ProoflineInfo', buffer = buf })
    move(47)
    vim.wait(85)
    assert(calls == before, event .. ' debounce shortened')
    assert(vim.wait(5000, function() return rendered(47) end, 1))
    move(48)
    assert(vim.wait(5000, function() return rendered(48) end, 1))
    assert(calls == before + 2, event .. ' duplicated a request')
  end
  print('15 moves coalesced to 1 request, superseded response ignored, edit/diagnostic debounce preserved')
end

local ok, err = xpcall(run, debug.traceback)
if not ok then print(err); vim.cmd('cquit!') end
vim.cmd('qa!')
