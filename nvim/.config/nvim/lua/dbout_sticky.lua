-- Sticky column header for vim-dadbod result buffers (filetype=dbout).
-- Shows the header + separator rows in a floating window pinned to the top of
-- the result window, kept in sync with horizontal scrolling.
local M = {}

local ns_group = vim.api.nvim_create_augroup("DboutStickyHeader", { clear = true })
local state = {} -- [result_win] = { float = win, buf = buf, header_line = n }

local function is_separator(line)
  return line ~= nil and line:find("%-%-") ~= nil and line:match("^[%s%-]+$") ~= nil
end

-- Compact every result set: shrink each column to its widest value and right-align.
local function format_buf(buf)
  local lines = vim.api.nvim_buf_get_lines(buf, 0, -1, false)
  local out, i = {}, 1
  local changed = false
  while i <= #lines do
    if lines[i + 1] and lines[i] ~= "" and is_separator(lines[i + 1]) then
      -- Column spans (char positions) from the dash runs.
      local spans, pos = {}, 1
      local sep = lines[i + 1]
      while true do
        local s, e = sep:find("%-+", pos)
        if not s then
          break
        end
        table.insert(spans, { s, e })
        pos = e + 1
      end
      local rows = {}
      local j = i
      while j <= #lines and lines[j] ~= "" and not lines[j]:match("^%(%d+ rows? affected%)") do
        if j ~= i + 1 then
          local cells = {}
          for k, sp in ipairs(spans) do
            local last = k == #spans and vim.fn.strchars(lines[j]) or sp[2]
            local cell = vim.fn.strcharpart(lines[j], sp[1] - 1, last - sp[1] + 1)
            cells[k] = vim.trim(cell)
          end
          table.insert(rows, cells)
        end
        j = j + 1
      end
      local widths = {}
      for k = 1, #spans do
        widths[k] = 1
        for _, r in ipairs(rows) do
          widths[k] = math.max(widths[k], vim.fn.strdisplaywidth(r[k]))
        end
      end
      local function render(cells)
        local parts = {}
        for k, c in ipairs(cells) do
          parts[k] = string.rep(" ", widths[k] - vim.fn.strdisplaywidth(c)) .. c
        end
        return table.concat(parts, "  ")
      end
      table.insert(out, render(rows[1]))
      local dashes = {}
      for k, w in ipairs(widths) do
        dashes[k] = string.rep("-", w)
      end
      table.insert(out, table.concat(dashes, "  "))
      for r = 2, #rows do
        table.insert(out, render(rows[r]))
      end
      changed = true
      i = j
    else
      table.insert(out, lines[i])
      i = i + 1
    end
  end
  if changed then
    local modifiable = vim.bo[buf].modifiable
    vim.bo[buf].modifiable = true
    vim.api.nvim_buf_set_lines(buf, 0, -1, false, out)
    vim.bo[buf].modifiable = modifiable
    vim.bo[buf].modified = false
  end
end

local function find_header(buf)
  local lines = vim.api.nvim_buf_get_lines(buf, 0, math.min(20, vim.api.nvim_buf_line_count(buf)), false)
  for i, line in ipairs(lines) do
    -- Separator row: only dashes, pluses, pipes and spaces (sqlcmd, sqlplus, psql, mysql).
    if i > 1 and line:find("%-%-") and line:match("^[%s%-%+|]+$") then
      return i - 1, { lines[i - 1], line }
    end
  end
end

local function close(win)
  local s = state[win]
  if not s then
    return
  end
  if vim.api.nvim_win_is_valid(s.float) then
    vim.api.nvim_win_close(s.float, true)
  end
  if vim.api.nvim_buf_is_valid(s.buf) then
    vim.api.nvim_buf_delete(s.buf, { force = true })
  end
  state[win] = nil
end

local function sync(win)
  local s = state[win]
  if not s then
    return
  end
  if not vim.api.nvim_win_is_valid(win) or vim.bo[vim.api.nvim_win_get_buf(win)].filetype ~= "dbout" then
    return close(win)
  end
  local info = vim.fn.getwininfo(win)[1]
  local view = vim.api.nvim_win_call(win, vim.fn.winsaveview)
  local hidden = view.topline <= s.header_line
  local width = math.max(1, info.width - info.textoff)
  if hidden then
    if vim.api.nvim_win_is_valid(s.float) then
      vim.api.nvim_win_close(s.float, true)
    end
    return
  end
  local cfg = {
    relative = "win",
    win = win,
    row = 0,
    col = info.textoff,
    width = width,
    height = 2,
    focusable = false,
    style = "minimal",
    zindex = 40,
  }
  if not vim.api.nvim_win_is_valid(s.float) then
    s.float = vim.api.nvim_open_win(s.buf, false, cfg)
    vim.wo[s.float].wrap = false
    vim.wo[s.float].winhighlight = "Normal:DboutStickyHeader"
  else
    vim.api.nvim_win_set_config(s.float, cfg)
  end
  vim.api.nvim_win_call(s.float, function()
    vim.fn.winrestview({ topline = 1, leftcol = view.leftcol })
  end)
end

local function attach(win)
  close(win)
  if not vim.api.nvim_win_is_valid(win) then
    return
  end
  local buf = vim.api.nvim_win_get_buf(win)
  local header_line, header = find_header(buf)
  if not header_line then
    return
  end
  local hbuf = vim.api.nvim_create_buf(false, true)
  vim.api.nvim_buf_set_lines(hbuf, 0, -1, false, header)
  vim.bo[hbuf].modifiable = false
  state[win] = { float = -1, buf = hbuf, header_line = header_line }
  sync(win)
end

local function attach_buf(buf)
  vim.schedule(function()
    if not vim.api.nvim_buf_is_valid(buf) then
      return
    end
    for _, win in ipairs(vim.fn.win_findbuf(buf)) do
      attach(win)
    end
  end)
end

function M.setup()
  vim.api.nvim_set_hl(0, "DboutStickyHeader", { default = true, link = "TabLineSel" })

  vim.api.nvim_create_autocmd({ "FileType", "BufWinEnter" }, {
    group = ns_group,
    callback = function(ev)
      if vim.bo[ev.buf].filetype == "dbout" then
        vim.opt_local.wrap = false
        vim.opt_local.cursorline = true
        vim.opt_local.sidescrolloff = 0
        if ev.event == "FileType" then
          format_buf(ev.buf)
        end
        attach_buf(ev.buf)
      end
    end,
  })

  vim.api.nvim_create_autocmd("User", {
    group = ns_group,
    pattern = "*DBExecutePost",
    callback = function()
      for win in pairs(state) do
        if vim.api.nvim_win_is_valid(win) then
          attach_buf(vim.api.nvim_win_get_buf(win))
        end
      end
    end,
  })

  vim.api.nvim_create_autocmd({ "WinScrolled", "WinResized" }, {
    group = ns_group,
    callback = function()
      for win in pairs(state) do
        sync(win)
      end
    end,
  })

  vim.api.nvim_create_autocmd({ "WinClosed" }, {
    group = ns_group,
    callback = function(ev)
      close(tonumber(ev.match))
    end,
  })

  vim.api.nvim_create_autocmd("BufWinLeave", {
    group = ns_group,
    callback = function(ev)
      for win, _ in pairs(state) do
        if vim.api.nvim_win_is_valid(win) and vim.api.nvim_win_get_buf(win) == ev.buf then
          close(win)
        end
      end
    end,
  })
end

return M
