-- Keymaps are automatically loaded on the VeryLazy event
-- Default keymaps that are always set: https://github.com/LazyVim/LazyVim/blob/main/lua/lazyvim/config/keymaps.lua
-- Add any additional keymaps here

-- Center the screen after half page down/up
-- Function stops the flickering from the zz command
local function lazy(keys)
  keys = vim.api.nvim_replace_termcodes(keys, true, false, true)
  return function()
    local old = vim.o.lazyredraw
    vim.o.lazyredraw = true
    vim.api.nvim_feedkeys(keys, "nx", false)
    vim.o.lazyredraw = old
  end
end

vim.keymap.set("n", "<c-d>", lazy("<c-d> zz"), { desc = "scroll down (centered)", remap = true })
vim.keymap.set("n", "<c-u>", lazy("<c-u> zz"), { desc = "scroll up (centered)", remap = true })

vim.keymap.set("n", "<F5>", "<Esc>:w<CR>:terminal python %<CR>", { desc = "Run current Python file" })

-- Forward keys that the Neovim terminal cannot tell apart to the Pi sidekick as CSI-u sequences.
vim.api.nvim_create_autocmd("TermOpen", {
  callback = function(args)
    local cli = vim.b[args.buf].sidekick_cli
    if not cli or cli.name ~= "pi" then
      return
    end

    local function send(sequence)
      return function()
        local chan = vim.b.terminal_job_id
        if chan then
          vim.api.nvim_chan_send(chan, sequence)
        end
      end
    end

    -- Ctrl+Enter
    vim.keymap.set("t", "<C-J>", send("\27[13;5u"), { buffer = args.buf, silent = true })
    -- Ctrl+Shift+L (the terminal reports it as Ctrl+L)
    vim.keymap.set("t", "<C-L>", send("\27[108;6u"), { buffer = args.buf, silent = true })
  end,
})
