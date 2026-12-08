---
description: "load relevant file:line locations into Neovim's quickfix list"
---

Populate the project Neovim's quickfix list with relevant locations using
`project.quickfix` (spawning Neovim in tmux automatically if none is open).

## Target

$ARGUMENTS

## Steps

1. If `$ARGUMENTS` describes what to locate (for example, callers of a symbol,
   search criteria, or a review area), find the matching files and 1-based line
   numbers in this worktree first.
2. If `$ARGUMENTS` is empty, collect the key file:line locations already
   identified in this conversation (findings, edits, or symbols just discussed).
3. Verify each path is an existing regular file and each line number is a valid
   1-based integer.
4. Call `project.quickfix` with a short descriptive `title`, `open: true`, and
   `items` (`file`, `line`, optional `col`, concise `text`, and optional `type`:
   `E`, `W`, `I`, or `N`).
5. Report how many locations were loaded into Neovim.
