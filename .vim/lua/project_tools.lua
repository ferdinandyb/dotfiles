local M = {}
local executable = vim.fn.expand("~/.local/bin/project-tools")

local function in_tmux()
  return vim.env.TMUX_PANE ~= nil and vim.env.TMUX_PANE ~= "" and vim.env.TMUX ~= nil and vim.env.TMUX ~= ""
end

local function cli(args, input)
  local command = { executable }
  vim.list_extend(command, args)
  local result = vim.system(command, { text = true, stdin = input }):wait(5000)
  if result.code ~= 0 then error(vim.trim(result.stderr or "project-tools failed")) end
  return vim.trim(result.stdout or "")
end

function M.root(dir)
  local target = dir and dir ~= "" and vim.fn.expand(dir) or vim.g.project_tools_root or vim.fn.getcwd()
  target = vim.uv.fs_realpath(target) or target
  local git = vim.fs.root(target, ".git")
  local root = git or target
  return vim.uv.fs_realpath(root) or root
end

local function initial_root()
  if vim.fn.argc() > 0 then
    local arg = vim.fn.fnamemodify(vim.fn.argv(0), ":p")
    local dir = vim.fn.isdirectory(arg) == 1 and arg or vim.fs.dirname(arg)
    if dir and vim.fn.isdirectory(dir) == 1 then
      local real = vim.uv.fs_realpath(dir) or dir
      local git = vim.fs.root(real, ".git")
      if git then return vim.uv.fs_realpath(git) or git end
    end
  end
  return M.root()
end

local function report(fn)
  local ok, err = pcall(fn)
  if not ok then vim.notify(tostring(err), vim.log.levels.ERROR, { title = "project-tools" }) end
end

function M.publish()
  if not in_tmux() then return end
  pcall(cli, { "register", "nvim" }, vim.json.encode({
    pid = vim.fn.getpid(),
    socket = vim.v.servername,
    worktree = M.root(),
  }))
end

function M.show(kind, directory)
  report(function()
    if not in_tmux() then error("project-tools requires tmux; launch " .. kind .. " directly") end
    cli({ "show", kind, M.root(directory) })
  end)
end

function M.bind(kind)
  report(function()
    if not in_tmux() then error("project-tools requires tmux") end
    local root = M.root()
    local result = vim.json.decode(cli({ "choices", kind, root }))
    local candidates = result.candidates or {}
    if #candidates == 0 then error("No registered " .. kind .. " for " .. root) end
    if #candidates == 1 then
      cli({ "resolve", kind, root, "--pick", candidates[1].pane })
      vim.notify("Associated " .. kind .. " " .. candidates[1].pane, vim.log.levels.INFO)
      return
    end
    vim.ui.select(candidates, {
      prompt = "Pin " .. kind .. " for " .. root,
      format_item = function(item)
        return item.pane .. " " .. (item.rootSessionID or item.sessionID or (item.review and item.review.slug) or item.socket or "unselected")
      end,
    }, function(item)
      if item then
        report(function()
          cli({ "resolve", kind, root, "--pick", item.pane })
          vim.notify("Associated " .. kind .. " " .. item.pane, vim.log.levels.INFO)
        end)
      end
    end)
  end)
end

function M.review_comments()
  report(function()
    local root = M.root()
    require("opencode").prompt(cli({ "review-prompt", root }))
  end)
end

local function focus_normal_window()
  if vim.bo.buftype == "" then return end
  for _, win in ipairs(vim.api.nvim_tabpage_list_wins(0)) do
    local buf = vim.api.nvim_win_get_buf(win)
    if vim.bo[buf].buftype == "" then
      vim.api.nvim_set_current_win(win)
      return
    end
  end
  vim.cmd("topleft split")
end

function M.open(data)
  if type(data) ~= "table" or type(data.file) ~= "string" or data.worktree ~= M.root() or data.pid ~= vim.fn.getpid() then
    error("Editor project association changed")
  end
  if vim.fn.mode(1):sub(1, 1) ~= "n" then error("Editor is busy; return to normal mode before opening files") end
  local stat = vim.uv.fs_stat(data.file)
  if not stat or stat.type ~= "file" then error("Not an existing regular file") end
  if vim.uv.fs_realpath(data.file) ~= data.file then error("File path changed during handoff") end
  if vim.bo.modified and (vim.o.autowrite or vim.o.autowriteall) then
    error("Refusing navigation with unsaved buffers and autowrite enabled")
  end
  focus_normal_window()
  if vim.bo.modified then vim.cmd("split") end
  local buffer = vim.fn.bufadd(data.file)
  vim.fn.bufload(buffer)
  vim.api.nvim_set_current_buf(buffer)
  if data.snapshot then
    vim.bo.readonly = true
    vim.bo.modifiable = false
  end
  local line = math.min(data.line or 1, math.max(1, vim.api.nvim_buf_line_count(0)))
  vim.api.nvim_win_set_cursor(0, { line, 0 })
  pcall(vim.cmd, "normal! zz")
  return 1
end

function M.is_empty_buffer()
  return vim.api.nvim_buf_get_name(0) == ""
    and not vim.bo.modified
    and vim.bo.buftype == ""
    and vim.api.nvim_buf_line_count(0) == 1
    and (vim.api.nvim_buf_get_lines(0, 0, 1, false)[1] or "") == ""
end

function M.quickfix(data)
  if type(data) ~= "table" or type(data.items) ~= "table" or data.worktree ~= M.root() or data.pid ~= vim.fn.getpid() then
    error("Editor project association changed")
  end
  vim.fn.setqflist({}, " ", { title = data.title or "OpenCode", items = data.items })
  if vim.fn.mode(1):sub(1, 1) == "n" then
    if #data.items > 0 and M.is_empty_buffer() then pcall(vim.cmd, "silent! cfirst") end
    if data.open ~= false then pcall(vim.cmd, "copen") end
  end
  return 1
end

local function unwrap_data(res)
  if type(res) == "table" and type(res.data) == "table" then return res.data end
  return res
end

local function create_session(server, root)
  local Promise = require("opencode.promise")
  return server:request("/api/session", "POST", { location = { directory = root } }):next(function(res)
    local session = unwrap_data(res)
    if type(session) ~= "table" or type(session.id) ~= "string" then
      return Promise.reject("OpenCode did not return a created session")
    end
    return session
  end)
end

local function create_and_show(server, root)
  return create_session(server, root):next(function(created)
    pcall(cli, { "show", "opencode", root, "--session", created.id })
    M.session_id = created.id
    return created
  end)
end

function M.setup()
  if M.initialized then return end
  M.initialized = true
  if in_tmux() and not vim.g.project_tools_root then
    vim.g.project_tools_root = initial_root()
  end
  local group = vim.api.nvim_create_augroup("ProjectTools", { clear = true })
  vim.api.nvim_create_autocmd("VimLeavePre", {
    group = group,
    callback = function()
      if in_tmux() then pcall(cli, { "unregister", "nvim", tostring(vim.fn.getpid()) }) end
    end,
  })
  vim.api.nvim_create_user_command("Tuicr", function(opts) M.show("tuicr", opts.args) end, { nargs = "?", complete = "dir", force = true })
  vim.api.nvim_create_user_command("OpencodeTmux", function(opts) M.show("opencode", opts.args) end, { nargs = "?", complete = "dir" })
  vim.api.nvim_create_user_command("ProjectBind", function(opts) M.bind(opts.args) end, {
    nargs = 1,
    complete = function() return { "opencode", "tuicr" } end,
  })
  vim.keymap.set("n", "<leader>ac", M.review_comments, { desc = "Send associated review comments to OpenCode" })

  local ok_ctx, Context = pcall(require, "opencode.context")
  if ok_ctx and type(Context.format) == "function" then
    local default_format = Context.format
    function Context.format(opts)
      if type(opts) == "table" and opts.rel and vim.g.project_tools_root then
        opts = vim.tbl_extend("force", opts, { rel = M.root() })
      end
      return default_format(opts)
    end
  end

  local ok_server, Server = pcall(require, "opencode.server")
  if ok_server and type(Server.resolve_session) == "function" then
    local default_resolve = Server.resolve_session
    local function fallback(self, root)
      return default_resolve(self):catch(function()
        return create_session(self, root)
      end)
    end

    function Server:resolve_session()
      local root = M.root()
      if not in_tmux() then return fallback(self, root) end
      local ok_choices, raw = pcall(cli, { "choices", "opencode", root })
      if not ok_choices then return fallback(self, root) end
      local ok_decode, found = pcall(vim.json.decode, raw)
      if not ok_decode or type(found) ~= "table" then return fallback(self, root) end

      return self:request("/api/info", "GET"):next(function(info)
        local server_pid = type(info) == "table" and info.pid or nil
        local function usable(target)
          if type(target) ~= "table" then return nil end
          if server_pid and target.serverPID and target.serverPID ~= server_pid then return nil end
          local sid = target.rootSessionID or target.sessionID
          if type(sid) == "string" and sid ~= "" then return sid end
          return nil
        end

        local chosen, sid
        if found.selected then
          sid = usable(found.selected)
          if sid then chosen = found.selected end
        end
        if not chosen then
          for _, candidate in ipairs(found.candidates or {}) do
            sid = usable(candidate)
            if sid then
              chosen = candidate
              break
            end
          end
        end

        if chosen and sid then
          return self:request("/api/session/" .. sid, "GET")
            :next(function(res)
              local session = unwrap_data(res)
              if type(session) == "table" and type(session.id) == "string" and session.location and M.root(session.location.directory) == root then
                pcall(cli, { "show", "opencode", root, "--pick", chosen.pane })
                M.session_id = session.id
                return session
              end
              return nil
            end)
            :catch(function() return nil end)
            :next(function(session)
              return session or create_and_show(self, root)
            end)
        end

        return create_and_show(self, root)
      end)
    end
  end

  M.publish()
end

return M
