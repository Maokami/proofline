vim.opt.runtimepath:prepend(assert(vim.env.LAZY_PATH, 'Set LAZY_PATH to a lazy.nvim checkout'))
require('lazy').setup({
  {
    dir = vim.fn.getcwd(),
    ft = { 'rattle', 'antt' },
    build = 'npm ci --ignore-scripts --include=dev && npm run build',
  },
}, {
  checker = { enabled = false },
  change_detection = { enabled = false },
  install = { missing = false },
  lockfile = vim.fn.tempname(),
})
