# AI Coding Workflow

Daily reference for working across **OpenCode v2**, **Neovim**, **`tuicr`**, and
**tmux**. Tools match automatically by canonical git worktree (or directory
outside git), independent of tmux session or window names.

## Tmux Shortcuts (work from any pane)

| Shortcut | Action |
|---|---|
| `Alt-o` | Focus or spawn the worktree's OpenCode window |
| `Alt-n` | Focus or spawn the worktree's Neovim window |
| `Alt-u` | Focus or spawn a full-screen `tuicr --working-tree` window |

If multiple instances exist in the same worktree, `project-tools` picks the
remembered pane, then the same tmux session, then the most recently active window.
Run `:ProjectBind opencode|tuicr` in Neovim only if you want to pin a
specific pane manually.

## Starting from OpenCode

- Press **`Alt-n`** to open or jump to Neovim in the session's current worktree.
- Ask OpenCode to open files (**`project.open`**, allowed) or load locations
  into quickfix (**`project.quickfix`**, allowed). Both spawn Neovim in tmux if
  none is open yet; quickfix pushes a new list so previous lists stay available
  via `:colder`.
- Press **`Alt-u`** or ask OpenCode to start a review (**`project.review`**,
  allowed) to open `tuicr`. Manual `tc`/`tuicr` launches are discovered the same
  way through `tuicr`'s `active_sessions.json`.
- Use **`/tuicr`** to read and address your review comments
  (`project.review_comments`, allowed — works while `tuicr` is open and after it
  closes).
- Ask OpenCode to annotate an active review (`project.review_add`, asks for
  approval before writing).
- Use **`/qf [query]`** to push discussed or searched `file:line` locations into
  Neovim's quickfix list.

## Starting from Neovim

### Interactive OpenCode (`opencode.nvim`)

| Key | Action |
|---|---|
| `<leader>aa` | Ask OpenCode about `@this` (cursor line or visual selection) |
| `<leader>as` | Select OpenCode prompt or command |
| `<leader>ae` / `af` / `ar` / `ad` / `at` | Explain / fix diagnostics / review / document / add tests |
| `ga{motion}` / `gaa` | Operator: send range or current line (dot-repeatable) |
| `<leader>ac` | Send current worktree's `tuicr` review comments to OpenCode |

Every send finds the worktree's OpenCode session (or creates one via
`POST /api/session` and spawns an OpenCode tmux window) and jumps focus to it.
Press **`Alt-n`** to jump right back to Neovim.

### In-Buffer One-Shot Edits & Search (`opencode_inline.lua`)

Runs isolated, read-only `opencode run --archived --format json --agent oneshot`
without touching your main OpenCode chat or session list. In the prompt float,
type `@` for repo file completion (`<Alt-Enter>` or `:w` submits, `q` / `<Esc>`
cancels); referenced `@file` paths are attached natively with `-f`.

| Key | Mode | Action |
|---|---|---|
| `<leader>ai` | Normal / Visual | Async inline edit (cursor line or replace selection) |
| `<leader>aq` | Normal | Semantic codebase search → quickfix (`:copen`) |
| `<leader>ax` | Normal | Cancel all in-flight inline requests |

## Reviewing in `tuicr`

- Press **`e`** on any diff line to open that file at the exact line in the
  worktree's Neovim (spawning Neovim if needed).
- Leave comments in `tuicr`, then run **`/tuicr`** in OpenCode (or
  **`<leader>ac`** in Neovim) to hand them off.

## Shell Helpers

- `oc` — focuses/spawns the worktree's OpenCode in tmux (runs `opencode`
  directly outside tmux).
- `ask` — `opencode run --archived --agent oneshot` for quick one-off CLI
  prompts.

## Fallbacks

- **`tuicr` editor (`~/bin/tuicr-editor`)**: outside tmux, or if `project-tools`
  fails, passes the same `+<line> <file>` arguments to `$EDITOR` inside the
  `tuicr` terminal. It uses `nvim` if `$EDITOR` is unset or points to the
  wrapper itself.
- **`opencode.nvim`**: outside tmux or if `project-tools` fails, falls back to
  `opencode.nvim`'s built-in resolver and creates a session automatically if
  none exists.
- **`tuicr` comment lookup**: falls back to `tuicr review list --repo <root>`
  even outside tmux.
