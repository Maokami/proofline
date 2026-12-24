return function(option)
  local value = vim.g['sidefang_' .. option]
  if value == nil then value = vim.g['proofline_' .. option] end
  return value ~= false
end
