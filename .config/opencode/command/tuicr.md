---
description: "read and address review comments from the worktree's tuicr session"
---

Fetch review comments from the active or most recent `tuicr` review for this
worktree using `project.review_comments`.

## Extra instructions

$ARGUMENTS

## Steps

1. Call `project.review_comments` (pass `directory` only if `$ARGUMENTS` names
   one explicitly).
2. If no review session exists yet, tell the user and offer to open one with
   `project.review`. If the session has zero comments, report that clearly and
   stop.
3. Otherwise, follow `$ARGUMENTS` if given (for example, summarize only or focus
   on specific comments). By default, address the comments in priority order:
   - `issue`: blocking — fix first.
   - `suggestion`: implement, or explain briefly why not.
   - `question`: answer clearly.
   - `note`: address or acknowledge briefly.
   - `praise`: no action required.
4. Reply cleanly by comment number, and do not add comments into `tuicr` unless
   the user explicitly asks you to.
