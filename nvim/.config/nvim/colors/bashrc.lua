-- A dark colourway built around the ANSI colours used by ~/.bashrc:
-- bright blue (working directory), cyan (git branch), and bright green (prompt).
-- The extra red, yellow, and violet accents cover diagnostics, diffs, and syntax
-- roles that the three prompt colours cannot distinguish on their own.

vim.cmd.highlight("clear")
if vim.fn.exists("syntax_on") == 1 then
  vim.cmd.syntax("reset")
end
vim.o.termguicolors = true
vim.g.colors_name = "bashrc"

local p = {
  bg = "#101419",
  bg_dark = "#0b0e12",
  bg_float = "#151b22",
  bg_highlight = "#1c2630",
  bg_visual = "#26384a",
  fg = "#d8dee9",
  fg_dim = "#9aa7b4",
  comment = "#687582",
  blue = "#729fcf", -- \e[1;34m
  cyan = "#34e2e2", -- readable true-colour equivalent of \e[0;36m
  green = "#8ae234", -- \e[1;32m
  red = "#ef6b73",
  yellow = "#e6c384",
  violet = "#c099ff",
  orange = "#e69875",
}

local set = vim.api.nvim_set_hl
local function hi(group, spec)
  set(0, group, spec)
end
local function link(group, target)
  hi(group, { link = target })
end

-- Editor chrome
hi("Normal", { fg = p.fg, bg = p.bg })
hi("NormalNC", { fg = p.fg_dim, bg = p.bg })
hi("NormalFloat", { fg = p.fg, bg = p.bg_float })
hi("FloatBorder", { fg = p.blue, bg = p.bg_float })
hi("FloatTitle", { fg = p.green, bg = p.bg_float, bold = true })
hi("Cursor", { fg = p.bg, bg = p.green })
hi("CursorLine", { bg = p.bg_highlight })
hi("CursorColumn", { bg = p.bg_highlight })
hi("ColorColumn", { bg = p.bg_highlight })
hi("LineNr", { fg = p.comment })
hi("CursorLineNr", { fg = p.green, bold = true })
hi("SignColumn", { fg = p.fg_dim, bg = p.bg })
hi("FoldColumn", { fg = p.comment, bg = p.bg })
hi("Folded", { fg = p.fg_dim, bg = p.bg_highlight })
hi("WinSeparator", { fg = p.bg_highlight })
hi("VertSplit", { fg = p.bg_highlight })
hi("StatusLine", { fg = p.fg, bg = p.bg_highlight })
hi("StatusLineNC", { fg = p.comment, bg = p.bg_dark })
hi("WinBar", { fg = p.blue, bg = p.bg, bold = true })
hi("WinBarNC", { fg = p.comment, bg = p.bg })
hi("TabLine", { fg = p.fg_dim, bg = p.bg_dark })
hi("TabLineFill", { bg = p.bg_dark })
hi("TabLineSel", { fg = p.green, bg = p.bg_highlight, bold = true })
hi("Visual", { bg = p.bg_visual })
hi("VisualNOS", { bg = p.bg_visual })
hi("Search", { fg = p.bg, bg = p.yellow })
hi("IncSearch", { fg = p.bg, bg = p.green, bold = true })
link("CurSearch", "IncSearch")
hi("MatchParen", { fg = p.cyan, bg = p.bg_highlight, bold = true })
hi("NonText", { fg = p.comment })
hi("Whitespace", { fg = p.bg_highlight })
hi("SpecialKey", { fg = p.comment })
hi("EndOfBuffer", { fg = p.bg })
hi("Directory", { fg = p.blue, bold = true })
hi("Title", { fg = p.blue, bold = true })
hi("Question", { fg = p.green })
hi("MoreMsg", { fg = p.green })
hi("ModeMsg", { fg = p.cyan, bold = true })
hi("ErrorMsg", { fg = p.red, bold = true })
hi("WarningMsg", { fg = p.yellow })
hi("WildMenu", { fg = p.bg, bg = p.blue })
hi("Pmenu", { fg = p.fg, bg = p.bg_float })
hi("PmenuSel", { fg = p.bg, bg = p.blue, bold = true })
hi("PmenuSbar", { bg = p.bg_highlight })
hi("PmenuThumb", { bg = p.comment })

-- Syntax and Treesitter fallbacks
hi("Comment", { fg = p.comment, italic = true })
hi("Constant", { fg = p.orange })
hi("String", { fg = p.green })
hi("Character", { fg = p.green })
hi("Number", { fg = p.orange })
hi("Boolean", { fg = p.orange, bold = true })
hi("Float", { fg = p.orange })
hi("Identifier", { fg = p.fg })
hi("Function", { fg = p.blue })
hi("Statement", { fg = p.violet })
hi("Conditional", { fg = p.violet })
hi("Repeat", { fg = p.violet })
hi("Label", { fg = p.cyan })
hi("Operator", { fg = p.cyan })
hi("Keyword", { fg = p.violet })
hi("Exception", { fg = p.red })
hi("PreProc", { fg = p.cyan })
hi("Include", { fg = p.violet })
hi("Define", { fg = p.violet })
hi("Macro", { fg = p.cyan })
hi("Type", { fg = p.cyan })
hi("StorageClass", { fg = p.violet })
hi("Structure", { fg = p.cyan })
hi("Typedef", { fg = p.cyan })
hi("Special", { fg = p.cyan })
hi("Delimiter", { fg = p.fg_dim })
hi("Underlined", { fg = p.blue, underline = true })
hi("Ignore", { fg = p.comment })
hi("Error", { fg = p.red })
hi("Todo", { fg = p.bg, bg = p.yellow, bold = true })

link("@variable", "Identifier")
hi("@variable.builtin", { fg = p.orange, italic = true })
link("@variable.parameter", "Identifier")
link("@constant", "Constant")
link("@constant.builtin", "Constant")
link("@string", "String")
link("@string.escape", "Special")
link("@string.special", "Special")
link("@character", "Character")
link("@number", "Number")
link("@boolean", "Boolean")
link("@function", "Function")
link("@function.builtin", "Function")
link("@function.call", "Function")
link("@function.method", "Function")
link("@constructor", "Type")
link("@keyword", "Keyword")
link("@keyword.function", "Keyword")
link("@keyword.return", "Keyword")
link("@keyword.operator", "Operator")
link("@operator", "Operator")
link("@type", "Type")
link("@type.builtin", "Type")
link("@property", "Identifier")
link("@attribute", "Special")
link("@tag", "Keyword")
link("@tag.attribute", "Identifier")
link("@tag.delimiter", "Delimiter")
link("@punctuation", "Delimiter")
link("@comment", "Comment")
link("@markup.heading", "Title")
link("@markup.link", "Underlined")
link("@markup.raw", "String")

-- LSP and diagnostics
hi("DiagnosticError", { fg = p.red })
hi("DiagnosticWarn", { fg = p.yellow })
hi("DiagnosticInfo", { fg = p.blue })
hi("DiagnosticHint", { fg = p.cyan })
hi("DiagnosticOk", { fg = p.green })
hi("DiagnosticUnderlineError", { sp = p.red, undercurl = true })
hi("DiagnosticUnderlineWarn", { sp = p.yellow, undercurl = true })
hi("DiagnosticUnderlineInfo", { sp = p.blue, undercurl = true })
hi("DiagnosticUnderlineHint", { sp = p.cyan, undercurl = true })
hi("LspInlayHint", { fg = p.comment, bg = p.bg_highlight, italic = true })
hi("LspReferenceText", { bg = p.bg_highlight })
hi("LspReferenceRead", { bg = p.bg_highlight })
hi("LspReferenceWrite", { bg = p.bg_visual, underline = true })
hi("LspSignatureActiveParameter", { fg = p.green, bold = true })

-- Diffs, version control, and common plugin groups
hi("DiffAdd", { fg = p.green, bg = "#17251a" })
hi("DiffChange", { fg = p.blue, bg = "#182330" })
hi("DiffDelete", { fg = p.red, bg = "#29191d" })
hi("DiffText", { fg = p.cyan, bg = "#203244", bold = true })
link("Added", "DiagnosticOk")
link("Changed", "DiagnosticInfo")
link("Removed", "DiagnosticError")
link("GitSignsAdd", "DiagnosticOk")
link("GitSignsChange", "DiagnosticInfo")
link("GitSignsDelete", "DiagnosticError")
link("TelescopeBorder", "FloatBorder")
link("TelescopeTitle", "FloatTitle")
hi("TelescopeMatching", { fg = p.green, bold = true })
hi("TelescopeSelection", { bg = p.bg_highlight, bold = true })
link("WhichKey", "Function")
link("WhichKeyGroup", "Type")
link("WhichKeyDesc", "Normal")
link("WhichKeySeparator", "Comment")
link("SnacksDashboardHeader", "Title")
link("SnacksDashboardKey", "DiagnosticOk")
link("SnacksDashboardDesc", "Normal")
link("SnacksDashboardIcon", "Function")
link("RenderMarkdownH1", "Title")
link("RenderMarkdownH2", "Function")
link("RenderMarkdownCode", "String")

-- Keep terminal applications visually aligned with the colourway.
vim.g.terminal_color_0 = p.bg_dark
vim.g.terminal_color_1 = p.red
vim.g.terminal_color_2 = p.green
vim.g.terminal_color_3 = p.yellow
vim.g.terminal_color_4 = p.blue
vim.g.terminal_color_5 = p.violet
vim.g.terminal_color_6 = p.cyan
vim.g.terminal_color_7 = p.fg
vim.g.terminal_color_8 = p.comment
vim.g.terminal_color_9 = p.red
vim.g.terminal_color_10 = p.green
vim.g.terminal_color_11 = p.yellow
vim.g.terminal_color_12 = p.blue
vim.g.terminal_color_13 = p.violet
vim.g.terminal_color_14 = p.cyan
vim.g.terminal_color_15 = "#ffffff"
