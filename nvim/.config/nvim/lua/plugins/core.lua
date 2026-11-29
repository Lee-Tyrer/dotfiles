-- Use a conventional project environment automatically. This handles uv's
-- default `.venv` layout while venv-selector remains available for exceptions.
local function project_python(root)
  if not root then
    return
  end
  for _, env in ipairs({ ".venv", "venv" }) do
    for _, executable in ipairs({ "bin/python", "Scripts/python.exe" }) do
      local python = vim.fs.joinpath(root, env, executable)
      if vim.uv.fs_stat(python) then
        return python
      end
    end
  end
  if vim.env.VIRTUAL_ENV then
    local python = vim.fs.joinpath(vim.env.VIRTUAL_ENV, "bin", "python")
    if vim.uv.fs_stat(python) then
      return python
    end
  end
end

return {
  {
    "MeanderingProgrammer/render-markdown.nvim",
    ft = { "markdown" },
    opts = {},
  },
  {
    "webhooked/kanso.nvim",
    opts = {
      colors = {
        palette = {
          mistBg0 = "#22262D",
        },
      },
      overrides = function(colors)
        local sidebar_bg = colors.palette.mistBg1
        return {
          NeoTreeNormal = { fg = colors.theme.ui.fg, bg = sidebar_bg },
          NeoTreeNormalNC = { fg = colors.theme.ui.fg, bg = sidebar_bg },
        }
      end,
    },
  },
  {
    "LazyVim/LazyVim",
    opts = {
      colorscheme = "kanso-mist",
    },
  },
  -- Ensure mason has packages installed
  {
    "mason-org/mason.nvim",
    opts = {
      ensure_installed = { "ruff", "mypy", "prettierd", "graphql-language-service-cli" },
    },
  },
  -- Python formatting: ruff only. Fix lint first, sort imports, then format,
  -- so the formatter has the last word on layout.
  {
    "stevearc/conform.nvim",
    opts = function(_, opts)
      opts.formatters_by_ft["htmldjango"] = { "djlint" }
      opts.formatters_by_ft["html"] = { "djlint" }
      opts.formatters_by_ft["python"] = { "ruff_fix", "ruff_organize_imports", "ruff_format" }
      opts.formatters = opts.formatters or {}
      local ruff_command = require("conform.util").find_executable({ ".venv/bin/ruff" }, "ruff")
      opts.formatters.ruff_fix = { command = ruff_command }
      opts.formatters.ruff_organize_imports = { command = ruff_command }
      opts.formatters.ruff_format = { command = ruff_command }
    end,
  },
  -- LSP functionality
  {
    "neovim/nvim-lspconfig",
    opts = {
      inlay_hints = { enabled = false },
      servers = {
        html = {
          filetypes = { "html", "htmldjango" },
          init_options = {
            provideFormatter = false,
          },
        },
        jinja_lsp = {
          filetypes = { "htmldjango", "html" },
        },
        -- graphql-lsp only attaches where a GraphQL config file resolves a root,
        -- so the extra filetypes pick up gql`...` tags only in GraphQL projects.
        graphql = {
          filetypes = {
            "graphql",
            "typescript",
            "typescriptreact",
            "javascript",
            "javascriptreact",
            "svelte",
          },
        },
        tailwindcss = {
          filetypes_include = { "svelte" },
          settings = {
            tailwindCSS = {
              includeLanguages = {
                svelte = "html",
              },
            },
          },
        },
        basedpyright = {
          before_init = function(_, config)
            local python = project_python(config.root_dir)
            if python then
              config.settings = config.settings or {}
              config.settings.python = config.settings.python or {}
              config.settings.python.pythonPath = python
            end
          end,
          settings = {
            basedpyright = {
              -- Ruff owns imports, so do not offer a second organizeImports action.
              disableOrganizeImports = true,
              analysis = {
                autoImportCompletions = true,
                autoSearchPaths = true,
                typeCheckingMode = "standard",
                diagnosticMode = "openFilesOnly",
              },
            },
          },
        },
      },
    },
  },
  {
    "nvim-treesitter/nvim-treesitter",
    opts = function(_, opts)
      -- graphql covers .graphql files and gql`...` template literals in ts/js.
      opts.ensure_installed = opts.ensure_installed or {}
      vim.list_extend(opts.ensure_installed, { "graphql" })
    end,
  },
  {
    "L3MON4D3/LuaSnip",
    version = "v2.*",
    build = "make install_jsregexp",
  },
  -- Generate docstrings using neogen
  {
    "danymat/neogen",
    dependencies = "nvim-treesitter/nvim-treesitter",
    config = true,
    version = "*",
    keys = { { "<leader>cc", ":lua require('neogen').generate()<CR>", desc = "Generate docstring" } },
  },
  -- Modify telescope features
  {
    "nvim-telescope/telescope.nvim",
    dependencies = { "nvim-lua/plenary.nvim" },
    keys = {
      {
        "<leader>fh",
        ":lua require('telescope.builtin').find_files({find_command = {'rg', '--files', '--hidden', '-g', '!.git'}})<CR>",
        desc = "Find files (hidden)",
      },
    },
    opts = {
      defaults = {
        path_display = { "smart" },
        layout_config = {
          horizontal = {
            preview_cutoff = 0,
          },
        },
      },
      pickers = {
        colorscheme = {
          enable_preview = true,
        },
      },
    },
  },
  {
    "folke/which-key.nvim",
    opts = {
      icons = {
        mappings = false,
      },
    },
  },
  {
    "otavioschwanck/arrow.nvim",
    opts = {
      show_icons = true,
      leader_key = ";",
      buffer_leader_key = "m",
      per_buffer_config = {
        lines = 10,
        sort_automatically = true,
      },
    },
  },
  {
    "folke/snacks.nvim",
    opts = {
      -- Open files from the lazygit popup in the parent Neovim instance.
      lazygit = {
        config = {
          os = {
            editPreset = "",
            edit = [=[[ -z "$NVIM" ] && (nvim -- {{filename}}) || (nvim --server "$NVIM" --remote-send "q" && nvim --server "$NVIM" --remote {{filename}})]=],
            editAtLine = [=[[ -z "$NVIM" ] && (nvim +{{line}} -- {{filename}}) || (nvim --server "$NVIM" --remote-send "q" && nvim --server "$NVIM" --remote {{filename}} && nvim --server "$NVIM" --remote-send ":{{line}}<CR>")]=],
            editAtLineAndWait = "nvim +{{line}} -- {{filename}}",
            openDirInEditor = [=[[ -z "$NVIM" ] && (nvim -- {{dir}}) || (nvim --server "$NVIM" --remote-send "q" && nvim --server "$NVIM" --remote {{dir}})]=],
            editInTerminal = false,
          },
        },
      },
      dashboard = {
        enabled = true,
        sections = {
          { section = "keys", title = "Keys", padding = 1 },
          { section = "recent_files", title = "Recent Files", indent = 1, padding = 1 },
          { section = "projects", title = "Projects", indent = 1, padding = 1 },
        },
      },
      indent = { animate = { duration = 0 } },
      scroll = { enabled = false },
    },
  },
  {
    "folke/noice.nvim",
    enabled = false,
  },
  {
    "sidekick.nvim",
    keys = {
      {
        "<leader>aa",
        function()
          require("sidekick.cli").toggle({ name = "pi" })
        end,
        desc = "Open Pi",
      },
    },
    opts = {
      nes = {
        enabled = false,
      },
      cli = {
        prompts = {
          improve = "Here is a function. Improve it for clarity, readability and obvious bug fixes, return the entire updated function and limit helpers while maintaining the same behaviour. Only provide bullet points explaining why this is better. Here is the code \n {this}",
          docstring = "Can you improve this docstring/comment? \n {this}",
        },
      },
    },
  },
}
