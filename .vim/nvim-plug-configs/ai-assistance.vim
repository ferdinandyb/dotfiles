"   opencode        <leader>a*   ask/select + prompt templates + review handoff
"   opencode_inline <leader>ai   inline edit (Normal: cursor, Visual: selection)
"                   <leader>aq   semantic search -> quickfix, <leader>ax cancel
"   operator        ga{motion} / gaa   (easy-align moved to gA, see vim-easy-align.vim)

Plug 'NickvanDyke/opencode.nvim'

lua << EOF
vim.g.opencode_opts = {
  server = {
    start = function() require("project_tools").show("opencode") end,
  },
  events = { permissions = { enabled = false } },
}
EOF
autocmd User PlugLoaded lua require("project_tools").setup()
autocmd User PlugLoaded lua require("opencode_inline").setup({ agent = "oneshot" })

" --- opencode keymaps --------------------------------------------------------
nnoremap <leader>aa <cmd>lua require("opencode").ask("@this: ")<cr>
xnoremap <leader>aa <cmd>lua require("opencode").ask("@this: ")<cr>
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
