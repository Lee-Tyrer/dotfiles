return {
  {
    "R-nvim/R.nvim",
    lazy = false,
    submodules = true,
    opts = {
      R_args = { "--quiet", "--no-save" },
      auto_start = "always",
      auto_quit = true,
      setwd = "nvim",

      rconsole_pos = "below,right",
      objbr_auto_start = true,
      objbr_place = "script,right",

      hook = {
        on_filetype = function()
          vim.keymap.set("n", "<Enter>", "<Plug>RDSendLine", { buffer = true, desc = "R: send line" })
          vim.keymap.set("x", "<Enter>", "<Plug>RSendSelection", { buffer = true, desc = "R: send selection" })
        end,
      },
    },
    config = function(_, opts)
      require("r").setup(opts)
    end,
  },

  {
    "nvim-treesitter/nvim-treesitter",
    opts = function(_, opts)
      opts.ensure_installed = opts.ensure_installed or {}
      vim.list_extend(opts.ensure_installed, { "r", "rnoweb", "csv", "markdown", "markdown_inline" })
    end,
  },
}
