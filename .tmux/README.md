# Tmux Configuration

## Quick Reference

 | Function          | Key Binding                       | Source                      |
 |-------------------|-----------------------------------|-----------------------------|
 | Prefix            | `Ctrl-Space`                      | Config                      |
 | New Window        | `Prefix + c`                      | Config                      |
 | New Session       | `Prefix + Ctrl-n`                 | Config                      |
 | Horizontal Split  | `Prefix + ü`                      | Config                      |
 | Vertical Split    | `Prefix + ö`                      | Config                      |
 | Navigate Panes    | `Ctrl-h/j/k/l`                    | Plugin (vim-tmux-navigator) |
 | Last Pane         | `Ctrl-é`                          | Plugin (vim-tmux-navigator) |
 | Copy Mode         | `Prefix + Escape` or `Prefix + ő` | Config                      |
 | Visual Selection  | `v` (in copy mode)                | Config                      |
 | Paste             | `Prefix + p` or `Prefix + ú`      | Config                      |
 | Save Session      | `Prefix + S`                      | Plugin (tmux-resurrect)     |
 | Restore Session   | `Prefix + R`                      | Plugin (tmux-resurrect)     |
 | Fuzzy Pane Picker | `Prefix + Ctrl-p`                 | Script (fzf-panes.tmux)     |
 | Session Switcher  | `Prefix + Ctrl-s`                 | Plugin (tmux-fzf)           |
 | Pane Switcher     | `Prefix + Ctrl-w`                 | Plugin (tmux-fzf)           |
 | Last Pane Toggle  | `Prefix + ,`                      | Config                      |
 | Install Plugins   | `Prefix + I`                      | Plugin (TPM)                |
 | Update Plugins    | `Prefix + U`                      | Plugin (TPM)                |
 | Remove Plugins    | `Prefix + Alt + U`                | Plugin (TPM)                |
 | Copy Command Line | `Prefix + y`                      | Plugin (tmux-yank)          |
 | Copy Working Dir  | `Prefix + Y`                      | Plugin (tmux-yank)          |
 | Copy Selection    | `y` (in copy mode)                | Plugin (tmux-yank)          |
 | Put Selection     | `Y` (in copy mode)                | Plugin (tmux-yank)          |
 | Regex Search      | `Prefix + /`                      | Plugin (tmux-copycat)       |
 | File Search       | `Prefix + Ctrl-f`                 | Plugin (tmux-copycat)       |
 | Git Status Search | `Prefix + Ctrl-g`                 | Plugin (tmux-copycat)       |
 | Hash Search       | `Prefix + Alt-h`                  | Plugin (tmux-copycat)       |
 | URL Search        | `Prefix + Ctrl-u`                 | Plugin (tmux-copycat)       |
 | Number Search     | `Prefix + Ctrl-d`                 | Plugin (tmux-copycat)       |
 | IP Search         | `Prefix + Alt-i`                  | Plugin (tmux-copycat)       |
 | Next Match        | `n` (in copycat mode)             | Plugin (tmux-copycat)       |
 | Previous Match    | `N` (in copycat mode)             | Plugin (tmux-copycat)       |
 | Open Selection    | `o` (in copy mode)                | Plugin (tmux-open)          |
 | Edit Selection    | `Ctrl-o` (in copy mode)           | Plugin (tmux-open)          |
 | Search Selection  | `Shift-s` (in copy mode)          | Plugin (tmux-open)          |
 | FZF URLs          | `Prefix + Ctrl-h`                 | Plugin (tmux-fzf-links)     |

## Project tools

`Alt-o` focuses or spawns the worktree's OpenCode window; `Alt-n` focuses or
spawns Neovim; `Alt-u` focuses or spawns a full-screen `tuicr --working-tree`
window. They match by canonical git worktree (or directory outside git) using
pane metadata and `tuicr`'s native `active_sessions.json` — no hooks, no window
name assumptions, and no imposed layout.

When multiple instances share a worktree, `project-tools` picks the remembered
pane, then the same tmux session, then the most recently active window. In Neovim,
`:ProjectBind opencode|tuicr` pins a specific pane manually, and
`<leader>ac` sends `tuicr` review comments to the project's OpenCode session.

`tuicr` uses `~/.local/lib/tuicr-editor/nvim` so `e` passes `+<line> <file>`,
routes to the worktree's Neovim in tmux (spawning it if needed), and falls back
to `$EDITOR`/`nvim` inside `tuicr` on any failure or outside tmux. See
`~/.config/agents/ai-assistance.md` for the full workflow reference.

## Plugins

  | Plugin         | Description                        |
  |----------------|------------------------------------|
  | tpm            | Plugin manager                     |
  | tmux-resurrect | Save/restore sessions              |
  | tmux-continuum | Auto-save sessions                 |
  | tmux-yank      | System clipboard integration       |
  | tmux-copycat   | Enhanced search in copy mode       |
  | tmux-open      | Open highlighted text/URLs         |
  | tmux-fzf       | FZF integration for sessions/panes |
  | tmux-fzf-links | FZF interface for opening URLs     |
  | tmux-window-name | Automatic window naming          |

## Scripts

  | Script                  | Description                      |
  |-------------------------|----------------------------------|
  | fzf-panes.tmux          | Advanced pane selection with MRU |
  | fzf-change-session.tmux | Session switching utilities      |
  | tmuxline_theme.sh       | Custom statusbar theme           |
