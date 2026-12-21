local dir = vim.fs.dirname(vim.fs.dirname(debug.getinfo(1, 'S').source:sub(2)))
dofile(dir .. '/nvim.lua')
