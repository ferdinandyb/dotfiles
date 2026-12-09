-- opencode_inline.lua — lightweight async inline edit & semantic search companion to opencode.nvim.
-- Inspired by ThePrimeagen/99 (https://github.com/ThePrimeagen/99) for extmark-anchored
-- async visual replacement and semantic-search-to-quickfix workflows.
--
-- Runs strictly via `opencode run --archived --format json` (no temp-file writes, no
-- session-list clutter, no tmux dependency).

local M = {}

local ns = vim.api.nvim_create_namespace("opencode_inline")
local spinner_frames = { "⠋", "⠙", "⠹", "⠸", "⠼", "⠴", "⠦", "⠧", "⠇", "⠏" }
local MAX_FILES = 5000

local defaults = {
  agent = "oneshot",
  model = nil,
  context_lines = 100,
}

local config = vim.deepcopy(defaults)
local active_jobs = {}
local next_id = 0

local function repo_root(buf)
  local name = buf and vim.api.nvim_buf_get_name(buf) or ""
  local dir = name ~= "" and vim.fs.dirname(name) or vim.fn.getcwd()
  return vim.fs.root(dir, ".git") or vim.fn.getcwd()
end

local function list_repo_files(cwd, cb)
  vim.system({ "git", "ls-files" }, { cwd = cwd, text = true }, function(res)
    local files = (res.code == 0 and res.stdout) and vim.split(res.stdout, "\n", { trimempty = true }) or {}
    if #files > MAX_FILES then files = vim.list_slice(files, 1, MAX_FILES) end
    vim.schedule(function() cb(files) end)
  end)
end

local function extract_at_files(prompt, cwd)
  local seen, files = {}, {}
  for token in prompt:gmatch("@([%w%._/%-%+]+)") do
    if not seen[token] then
      local full = vim.fs.normalize(cwd .. "/" .. token)
      local st = vim.uv.fs_stat(full)
      if st and st.type == "file" then
        seen[token] = true
        table.insert(files, full)
      end
    end
  end
  return files
end

local function filter_files(repo_files, query)
  local q = query:lower()
  local matches = {}
  for _, f in ipairs(repo_files) do
    if q == "" or f:lower():find(q, 1, true) then
      table.insert(matches, { word = f, abbr = f })
      if #matches >= 30 then break end
    end
  end
  return matches
end

local function strip_outer_fence(text)
  local trimmed = text:gsub("^%s*\n", ""):gsub("\n%s*$", "")
  local inner = trimmed:match("^```[%w_%-%+%./]*\n(.-)\n```$")
  if inner then return inner end
  if trimmed:match("^```[%w_%-%+%./]*\n```$") then return "" end
  return trimmed
end

local function open_prompt(title, cwd, on_submit)
  local buf = vim.api.nvim_create_buf(false, true)
  vim.api.nvim_buf_set_name(buf, "opencode-inline://prompt-" .. buf)
  vim.b[buf].ale_enabled = 0
  vim.b[buf].coc_enabled = 0
  vim.b[buf].auto_save = 0
  vim.bo[buf].bufhidden = "wipe"
  vim.bo[buf].buftype = "acwrite"
  vim.bo[buf].filetype = "opencode_inline_prompt"
  vim.bo[buf].swapfile = false

  local width = math.min(90, math.max(50, math.floor(vim.o.columns * 0.6)))
  local height = 6
  local win = vim.api.nvim_open_win(buf, true, {
    relative = "editor",
    width = width,
    height = height,
    row = math.floor((vim.o.lines - height) / 2) - 1,
    col = math.floor((vim.o.columns - width) / 2),
    style = "minimal",
    border = "rounded",
    title = " " .. title .. " (<A-CR> / :w submit, q cancel, @file) ",
    title_pos = "center",
  })
  vim.wo[win].wrap = true
  vim.wo[win].linebreak = true

  local repo_files = {}
  list_repo_files(cwd, function(files) repo_files = files end)

  vim.api.nvim_create_autocmd({ "TextChangedI", "TextChangedP" }, {
    buffer = buf,
    callback = function()
      if #repo_files == 0 then return end
      if vim.fn.pumvisible() == 1 and vim.fn.complete_info({ "selected" }).selected ~= -1 then return end
      local line = vim.api.nvim_get_current_line()
      local col = vim.api.nvim_win_get_cursor(0)[2]
      local at_pos, query = line:sub(1, col):match("()@([%w%._/%-%+]*)$")
      if not at_pos then return end
      local matches = filter_files(repo_files, query)
      if #matches > 0 then vim.fn.complete(at_pos + 1, matches) end
    end,
  })

  local closed = false
  local function close()
    if closed then return end
    closed = true
    vim.cmd("stopinsert")
    if vim.api.nvim_win_is_valid(win) then vim.api.nvim_win_close(win, true) end
  end

  local function submit(defer_close)
    if closed then return end
    closed = true
    local text = vim.trim(table.concat(vim.api.nvim_buf_get_lines(buf, 0, -1, false), "\n"))
    if vim.api.nvim_buf_is_valid(buf) then vim.bo[buf].modified = false end
    local finish = function()
      vim.cmd("stopinsert")
      if vim.api.nvim_win_is_valid(win) then vim.api.nvim_win_close(win, true) end
      if text ~= "" then on_submit(text, extract_at_files(text, cwd)) end
    end
    if defer_close then vim.schedule(finish) else finish() end
  end

  vim.api.nvim_create_autocmd("BufWriteCmd", { buffer = buf, callback = function() submit(true) end })
  vim.keymap.set({ "i", "n" }, "<M-CR>", function() submit(false) end, { buffer = buf, nowait = true })
  vim.keymap.set("n", "<CR>", function() submit(false) end, { buffer = buf, nowait = true })
  vim.keymap.set("n", "q", close, { buffer = buf, nowait = true })
  vim.keymap.set("n", "<Esc>", close, { buffer = buf, nowait = true })
  vim.cmd("startinsert")
end

local function attach_spinner(buf, start0, label, end0_excl)
  local status = label
  local frame = 1
  local stopped = false
  local function virt() return { { { spinner_frames[frame] .. " " .. status .. "...", "Comment" } } } end
  local top_id = vim.api.nvim_buf_set_extmark(buf, ns, start0, 0, { virt_lines_above = true, virt_lines = virt() })
  local bot_id = end0_excl and vim.api.nvim_buf_set_extmark(buf, ns, math.max(start0, end0_excl - 1), 0, {
    virt_lines_above = false,
    virt_lines = virt(),
  }) or nil

  local timer = vim.uv.new_timer()
  timer:start(120, 120, vim.schedule_wrap(function()
    if stopped or not vim.api.nvim_buf_is_valid(buf) then return end
    frame = (frame % #spinner_frames) + 1
    local lines = virt()
    local top_pos = vim.api.nvim_buf_get_extmark_by_id(buf, ns, top_id, {})
    if #top_pos > 0 then
      vim.api.nvim_buf_set_extmark(buf, ns, top_pos[1], 0, { id = top_id, virt_lines_above = true, virt_lines = lines })
    end
    if bot_id then
      local bot_pos = vim.api.nvim_buf_get_extmark_by_id(buf, ns, bot_id, {})
      if #bot_pos > 0 then
        vim.api.nvim_buf_set_extmark(buf, ns, bot_pos[1], 0, { id = bot_id, virt_lines_above = false, virt_lines = lines })
      end
    end
  end))
  return {
    set_status = function(text) status = label .. " (" .. text .. ")" end,
    stop = function()
      if stopped then return end
      stopped = true
      timer:stop()
      timer:close()
      if vim.api.nvim_buf_is_valid(buf) then
        pcall(vim.api.nvim_buf_del_extmark, buf, ns, top_id)
        if bot_id then pcall(vim.api.nvim_buf_del_extmark, buf, ns, bot_id) end
      end
    end,
  }
end

local function run_opencode(prompt, opts, callbacks)
  next_id = next_id + 1
  local id = next_id
  local cmd = { "opencode", "run", "--archived", "--format", "json" }
  if config.agent and config.agent ~= "" then vim.list_extend(cmd, { "--agent", config.agent }) end
  if config.model and config.model ~= "" then vim.list_extend(cmd, { "-m", config.model }) end
  for _, file in ipairs(opts.files or {}) do vim.list_extend(cmd, { "-f", file }) end

  local cancelled = false
  local stdout_buf = ""
  local stderr_chunks = {}
  local last_msg_id
  local msg_texts = {}
  local last_error

  local function handle_line(line)
    if line == "" then return end
    local ok, ev = pcall(vim.json.decode, line)
    if not ok or type(ev) ~= "table" then return end
    if ev.type == "text" and type(ev.part) == "table" then
      local mid = ev.part.messageID or "_"
      last_msg_id = mid
      msg_texts[mid] = msg_texts[mid] or {}
      table.insert(msg_texts[mid], ev.part.text or "")
    elseif ev.type == "tool_use" and type(ev.part) == "table" and callbacks.on_status then
      callbacks.on_status(ev.part.tool or "tool")
    elseif ev.type == "error" then
      last_error = (type(ev.error) == "table" and ev.error.message) or tostring(ev.error or "OpenCode error")
    end
  end

  local proc = vim.system(cmd, {
    cwd = opts.cwd,
    text = true,
    stdin = prompt,
    stdout = vim.schedule_wrap(function(_, data)
      if cancelled or not data then return end
      stdout_buf = stdout_buf .. data
      while true do
        local nl = stdout_buf:find("\n", 1, true)
        if not nl then break end
        local line = stdout_buf:sub(1, nl - 1)
        stdout_buf = stdout_buf:sub(nl + 1)
        handle_line(line)
      end
    end),
    stderr = vim.schedule_wrap(function(_, data)
      if data then table.insert(stderr_chunks, data) end
    end),
  }, vim.schedule_wrap(function(obj)
    active_jobs[id] = nil
    if cancelled then
      callbacks.on_done("cancelled", "")
      return
    end
    if stdout_buf ~= "" then handle_line(stdout_buf) end
    if obj.code ~= 0 or last_error then
      local msg = last_error or vim.trim(table.concat(stderr_chunks, ""))
      if msg == "" then msg = "opencode exited with code " .. tostring(obj.code) end
      callbacks.on_done("failed", msg)
      return
    end
    local text = last_msg_id and table.concat(msg_texts[last_msg_id] or {}, "") or ""
    if opts.strip_fence then text = strip_outer_fence(text) end
    callbacks.on_done("success", text)
  end))

  active_jobs[id] = {
    cancel = function()
      cancelled = true
      pcall(function() proc:kill("sigterm") end)
      if callbacks.on_cancel then callbacks.on_cancel() end
    end,
  }
  return id
end

local function surrounding_context(buf, start0, end0_excl)
  local total = vim.api.nvim_buf_line_count(buf)
  local from = math.max(0, start0 - config.context_lines)
  local to = math.min(total, end0_excl + config.context_lines)
  return table.concat(vim.api.nvim_buf_get_lines(buf, from, to, false), "\n")
end

local function anchor_range(buf, start0, end0_excl)
  local last_row = math.max(start0, end0_excl - 1)
  local last_line = vim.api.nvim_buf_get_lines(buf, last_row, last_row + 1, false)[1] or ""
  local snapshot = vim.api.nvim_buf_get_lines(buf, start0, end0_excl, false)
  local mark = vim.api.nvim_buf_set_extmark(buf, ns, start0, 0, {
    end_row = last_row,
    end_col = #last_line,
    right_gravity = false,
    end_right_gravity = true,
    invalidate = true,
  })
  return {
    get = function()
      if not vim.api.nvim_buf_is_valid(buf) then return nil, "Buffer was closed" end
      local pos = vim.api.nvim_buf_get_extmark_by_id(buf, ns, mark, { details = true })
      if #pos == 0 or (pos[3] and pos[3].invalid) then return nil, "Target range was deleted while request was running" end
      local r1 = pos[1]
      local r2 = (pos[3] and pos[3].end_row or r1) + 1
      local current = vim.api.nvim_buf_get_lines(buf, r1, r2, false)
      if not vim.deep_equal(current, snapshot) then
        return nil, "Target range was modified while request was running; buffer unchanged"
      end
      return r1, r2
    end,
    clear = function()
      if vim.api.nvim_buf_is_valid(buf) then pcall(vim.api.nvim_buf_del_extmark, buf, ns, mark) end
    end,
  }
end

local outside_selection = "OUTSIDE_SELECTION:"

local function run_edit(buf, start0, end0_excl, title, build_prompt, opts, visual)
  opts = opts or {}
  local cwd = repo_root(buf)
  local start_job = function(user_prompt, files)
    local marks = anchor_range(buf, start0, end0_excl)
    local spin = attach_spinner(buf, start0, title, end0_excl)
    local cleanup = function()
      spin.stop()
      marks.clear()
    end
    run_opencode(build_prompt(user_prompt), { cwd = cwd, files = files, strip_fence = true }, {
      on_status = spin.set_status,
      on_cancel = cleanup,
      on_done = function(status, text)
        local r1, r2_or_err = marks.get()
        cleanup()
        if status == "cancelled" then return end
        if status == "failed" then
          vim.notify(text, vim.log.levels.ERROR, { title = "opencode_inline" })
          return
        end
        if not r1 then
          vim.notify(r2_or_err or "Target range unavailable", vim.log.levels.WARN, { title = "opencode_inline" })
          return
        end
        local response = vim.trim(text)
        if visual and vim.startswith(response, outside_selection) then
          local reason = vim.trim(response:sub(#outside_selection + 1))
          vim.notify(vim.trim("Widen the selection. " .. reason), vim.log.levels.WARN, { title = "opencode_inline" })
          return
        end
        if response == "" then
          vim.notify("OpenCode returned empty output; buffer unchanged", vim.log.levels.WARN, { title = "opencode_inline" })
          return
        end
        local ok, err = pcall(vim.api.nvim_buf_set_lines, buf, r1, r2_or_err, false, vim.split(text, "\n", { plain = true }))
        if not ok then vim.notify(tostring(err), vim.log.levels.ERROR, { title = "opencode_inline" }) end
      end,
    })
  end

  if opts.prompt then
    start_job(opts.prompt, extract_at_files(opts.prompt, cwd))
  else
    open_prompt(title, cwd, start_job)
  end
end

function M.visual(opts)
  local buf = vim.api.nvim_get_current_buf()
  local start0 = math.max(0, vim.fn.line("'<") - 1)
  local end0_excl = math.max(start0 + 1, vim.fn.line("'>"))
  local file = vim.api.nvim_buf_get_name(buf)
  local ft = vim.bo[buf].filetype
  local selected = table.concat(vim.api.nvim_buf_get_lines(buf, start0, end0_excl, false), "\n")
  local context = surrounding_context(buf, start0, end0_excl)

  run_edit(buf, start0, end0_excl, "Replace selection", function(instruction)
    return table.concat({
      "Replace ONLY the lines inside <SELECTION> in " .. (file ~= "" and file or "[unsaved]") .. " (filetype: " .. (ft ~= "" and ft or "plain") .. ").",
      "Treat the surrounding context as read-only. Do not append new declarations to work around the selection boundary.",
      "If completing the request requires changes outside the selection, such as to a function signature or callers, output one line: " .. outside_selection .. " <brief reason>",
      "Otherwise output ONLY the replacement lines with matching indentation. No markdown code fences, no commentary, no line numbers.",
      "<SELECTION>",
      selected,
      "</SELECTION>",
      "<SURROUNDING_CONTEXT>",
      context,
      "</SURROUNDING_CONTEXT>",
      "<INSTRUCTION>",
      instruction,
      "</INSTRUCTION>",
    }, "\n")
  end, opts, true)
end

function M.inline(opts)
  local buf = vim.api.nvim_get_current_buf()
  local row = math.max(0, vim.api.nvim_win_get_cursor(0)[1] - 1)
  local file = vim.api.nvim_buf_get_name(buf)
  local ft = vim.bo[buf].filetype
  local current = vim.api.nvim_buf_get_lines(buf, row, row + 1, false)[1] or ""
  local total = vim.api.nvim_buf_line_count(buf)
  local from = math.max(0, row - config.context_lines)
  local to = math.min(total, row + 1 + config.context_lines)
  local before = table.concat(vim.api.nvim_buf_get_lines(buf, from, row, false), "\n")
  local after = table.concat(vim.api.nvim_buf_get_lines(buf, row + 1, to, false), "\n")

  run_edit(buf, row, row + 1, "Inline edit", function(instruction)
    return table.concat({
      "Edit or generate code at <CURSOR_LINE> in " .. (file ~= "" and file or "[unsaved]") .. " (filetype: " .. (ft ~= "" and ft or "plain") .. ").",
      "Your output replaces <CURSOR_LINE> directly (it may be multiple lines). Preserve indentation. Output ONLY raw code: no markdown code fences, no commentary.",
      "<BEFORE>",
      before,
      "</BEFORE>",
      "<CURSOR_LINE>",
      current,
      "</CURSOR_LINE>",
      "<AFTER>",
      after,
      "</AFTER>",
      "<INSTRUCTION>",
      instruction,
      "</INSTRUCTION>",
    }, "\n")
  end, opts)
end

local function parse_search_items(text, cwd)
  local items = {}
  for _, line in ipairs(vim.split(text, "\n", { trimempty = true })) do
    local path, lnum, col, note = line:match("^%s*(.-):(%d+):(%d+):%s*(.+)$")
    if not path then
      path, lnum, note = line:match("^%s*(.-):(%d+):%s*(.+)$")
      col = "1"
    end
    if path and lnum and note then
      path = path:gsub("^`", ""):gsub("`$", "")
      local full = path:sub(1, 1) == "/" and path or vim.fs.normalize(cwd .. "/" .. path)
      table.insert(items, { filename = full, lnum = tonumber(lnum), col = tonumber(col) or 1, text = vim.trim(note) })
    end
  end
  return items
end

local function is_empty_buffer()
  local ok, pt = pcall(require, "project_tools")
  if ok and type(pt.is_empty_buffer) == "function" then return pt.is_empty_buffer() end
  return vim.api.nvim_buf_get_name(0) == ""
    and not vim.bo.modified
    and vim.bo.buftype == ""
    and vim.api.nvim_buf_line_count(0) == 1
    and (vim.api.nvim_buf_get_lines(0, 0, 1, false)[1] or "") == ""
end

function M.search(opts)
  opts = opts or {}
  local buf = vim.api.nvim_get_current_buf()
  local cwd = repo_root(buf)
  local row = math.max(0, vim.api.nvim_win_get_cursor(0)[1] - 1)

  local start_job = function(query, files)
    local spin = attach_spinner(buf, row, "Searching")
    local prompt = table.concat({
      "Search this codebase for the request below using read/glob/grep tools.",
      "Output ONLY matching locations, one per line, in this exact format:",
      "relative/path/to/file.ext:line:col: short explanation",
      "Rules: 1-based line and column, single-line explanation, no markdown, no bullets, no numbering, no preamble.",
      "<QUERY>",
      query,
      "</QUERY>",
    }, "\n")

    run_opencode(prompt, { cwd = cwd, files = files }, {
      on_status = spin.set_status,
      on_cancel = spin.stop,
      on_done = function(status, text)
        spin.stop()
        if status == "cancelled" then return end
        if status == "failed" then
          vim.notify(text, vim.log.levels.ERROR, { title = "opencode_inline" })
          return
        end
        local items = parse_search_items(text, cwd)
        if #items == 0 then
          vim.notify("No search results found", vim.log.levels.INFO, { title = "opencode_inline" })
          return
        end
        local short = query:gsub("%s+", " "):sub(1, 40)
        vim.fn.setqflist({}, " ", { title = "OpenCode Search: " .. short, items = items })
        if vim.fn.mode(1):sub(1, 1) == "n" and vim.api.nvim_win_get_config(0).relative == "" then
          if is_empty_buffer() then pcall(vim.cmd, "silent! cfirst") end
          pcall(vim.cmd, "copen")
        else
          vim.notify(#items .. " search results loaded (:copen)", vim.log.levels.INFO, { title = "opencode_inline" })
        end
      end,
    })
  end

  if opts.prompt then
    start_job(opts.prompt, extract_at_files(opts.prompt, cwd))
  else
    open_prompt("Search codebase", cwd, start_job)
  end
end

function M.stop_all()
  local count = 0
  for id, job in pairs(active_jobs) do
    active_jobs[id] = nil
    job.cancel()
    count = count + 1
  end
  if count > 0 then
    vim.notify("Cancelled " .. count .. " opencode_inline request(s)", vim.log.levels.INFO, { title = "opencode_inline" })
  end
end

function M.setup(opts)
  config = vim.tbl_deep_extend("force", vim.deepcopy(defaults), opts or {})
  local group = vim.api.nvim_create_augroup("OpencodeInline", { clear = true })
  vim.api.nvim_create_autocmd("VimLeavePre", { group = group, callback = M.stop_all })
end

M._parse_search_items = parse_search_items
M._strip_outer_fence = strip_outer_fence
M._filter_files = filter_files

return M
