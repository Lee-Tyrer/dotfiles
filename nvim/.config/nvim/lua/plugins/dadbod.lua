return {
  {
    "tpope/vim-dadbod",
  },
  {
    "kristijanhusak/vim-dadbod-ui",
    dependencies = {
      { "tpope/vim-dadbod", lazy = true },
    },
    init = function()
      -- sqlcmd: never wrap result rows.
      vim.env.SQLCMDCOLWIDTH = "65535"
      -- Pin the column header row of result buffers.
      require("dbout_sticky").setup()

      vim.g.db_ui_use_nerd_fonts = 1
      -- Connections are machine-specific. Define vim.g.dbs outside this repository.
    end,
  },
}
