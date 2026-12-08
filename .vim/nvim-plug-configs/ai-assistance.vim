"   opencode  <leader>a*   ask/prompt/select + prompt templates
"   operator  ga{motion} / gaa   (easy-align moved to gA, see vim-easy-align.vim)
"   99        <leader>k*   (kilenc): ks search, kv visual replace
"

Plug 'NickvanDyke/opencode.nvim'

" Must be set before plug#end() -- opencode merges vim.g.opencode_opts into
" its config the first time that loads, so a PlugLoaded hook would be too
" late. Default spawn is floaterm; swap `start =` below for
" spawn_opencode_tmux_or_ghostty to use the fallback instead.
lua << EOF
local function spawn_opencode_tmux_or_ghostty()
  local cwd = vim.fn.getcwd()
  if vim.env.TMUX then
    vim.system({ vim.fn.expand("~/.tmux/scripts/opencode-pane"), "ensure" })
  elseif vim.fn.has("mac") == 1 then
    vim.system({
      "osascript",
      "-e", 'tell application "Ghostty"',
      "-e", 'split (focused terminal of front window) direction right'
          .. ' with configuration {command:"opencode",'
          .. ' initial working directory:"' .. cwd .. '"}',
      "-e", "end tell",
    })
  else
    vim.system({
      "ghostty", "+new-window", "--working-directory=" .. cwd,
      "-e", "opencode",
    })
  end
end

local function spawn_opencode_floaterm()
  vim.cmd("OpencodeFloat")
end

vim.g.opencode_opts = {
  server = {
    -- start = spawn_opencode_tmux_or_ghostty, -- fallback: tmux pane / Ghostty split
    start = spawn_opencode_floaterm,
  },
}
EOF
autocmd User PlugLoaded lua require("opencode_inline").setup({ agent = "oneshot" })

" --- opencode keymaps --------------------------------------------------------
nnoremap <leader>aa <cmd>lua require("opencode").ask("@this: ")<cr>
xnoremap <leader>aa <cmd>lua require("opencode").ask("@this: ")<cr>
nnoremap <leader>ap <cmd>lua require("opencode").prompt("@this")<cr>
xnoremap <leader>ap <cmd>lua require("opencode").prompt("@this")<cr>
nnoremap <leader>as <cmd>lua require("opencode").select()<cr>
xnoremap <leader>as <cmd>lua require("opencode").select()<cr>

" Prompt templates (fire immediately; swap prompt() -> ask() to edit first).
nnoremap <leader>ae <cmd>lua require("opencode").prompt("Explain @this and its context")<cr>
xnoremap <leader>ae <cmd>lua require("opencode").prompt("Explain @this and its context")<cr>
nnoremap <leader>af <cmd>lua require("opencode").prompt("Fix @diagnostics")<cr>
xnoremap <leader>af <cmd>lua require("opencode").prompt("Fix @diagnostics")<cr>
nnoremap <leader>ar <cmd>lua require("opencode").prompt("Review @this for correctness and readability")<cr>
xnoremap <leader>ar <cmd>lua require("opencode").prompt("Review @this for correctness and readability")<cr>
nnoremap <leader>ad <cmd>lua require("opencode").prompt("Add comments documenting @this")<cr>
xnoremap <leader>ad <cmd>lua require("opencode").prompt("Add comments documenting @this")<cr>
nnoremap <leader>at <cmd>lua require("opencode").prompt("Add tests for @this")<cr>
xnoremap <leader>at <cmd>lua require("opencode").prompt("Add tests for @this")<cr>

lua << EOF
local function tuicr_comments_to_opencode()
  local cwd = vim.fn.getcwd()
  local list_out = vim.fn.system({ "tuicr", "review", "list", "--repo", cwd })
  if vim.v.shell_error ~= 0 then
    vim.notify("tuicr review list failed", vim.log.levels.ERROR, { title = "tuicr" })
    return
  end
  local ok, sessions = pcall(vim.json.decode, list_out)
  if not ok then
    vim.notify("tuicr review list: bad JSON", vim.log.levels.ERROR, { title = "tuicr" })
    return
  end
  local active
  for _, s in ipairs(sessions) do
    if s.active then active = s end
  end
  if not active then
    vim.notify("No active tuicr session for this repo", vim.log.levels.WARN, { title = "tuicr" })
    return
  end
  local comments_out = vim.fn.system({ "tuicr", "review", "comments", "--repo", cwd, "--session", active.slug })
  if vim.v.shell_error ~= 0 then
    vim.notify("tuicr review comments failed", vim.log.levels.ERROR, { title = "tuicr" })
    return
  end
  local comments = vim.json.decode(comments_out)
  if #comments == 0 then
    vim.notify("No tuicr comments yet", vim.log.levels.INFO, { title = "tuicr" })
    return
  end
  local lines = {
    "I reviewed your code with tuicr and have the following comments. Please address them.",
    "",
  }
  for i, c in ipairs(comments) do
    local tag = "[" .. c.comment_type:upper() .. "]"
    local loc = c.path and (" `" .. c.path .. (c.start_line and (":" .. c.start_line) or "") .. "`") or ""
    table.insert(lines, i .. ". " .. tag .. loc .. " - " .. c.content)
  end
  require("opencode").prompt(table.concat(lines, "\n"))
end

vim.keymap.set("n", "<leader>ac", tuicr_comments_to_opencode, { desc = "Push tuicr review comments to opencode" })
EOF

" Operator: ga{motion} sends a range, gaa sends the current line (dot-repeatable).
" Must be <expr> because operator() primes operatorfunc and returns 'g@'.
nnoremap <expr> ga luaeval('require("opencode").operator("@this ")')
xnoremap <expr> ga luaeval('require("opencode").operator("@this ")')
nnoremap <expr> gaa luaeval('require("opencode").operator("@this ")') . '_'

" --- opencode_inline keymaps -------------------------------------------------
nnoremap <leader>ai <cmd>lua require("opencode_inline").inline()<cr>
xnoremap <leader>ai :<C-u>lua require("opencode_inline").visual()<cr>
nnoremap <leader>aq <cmd>lua require("opencode_inline").search()<cr>
nnoremap <leader>ax <cmd>lua require("opencode_inline").stop_all()<cr>
