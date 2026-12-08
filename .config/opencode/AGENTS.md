Current user is Bence Ferdinandy.

This configuration targets OpenCode v2. Tool references in older skills map
`bash` to `shell`, `task` to `subagent`, and `apply_patch` to `patch`.
These are tool names, not replacements for shell command names.

# Language

Try to follow ASD-STE100 for technical texts.

# Only include references available to everyone

Untracked plan files, the contents, plans, phases of untracked plan files,
taskagent tasks must not be referenced in any documentation, code, ticket that
will be viewed by other people. E.g. committed files should never reference
them, jira tickets should not reference them.

# Minimal comments and changes

Reasoning for the code (the why) belongs in commit messages, not comments,
unless the piece of code is extremely non-trivial or has magic strings/numbers.
If you can do something with smaller changes with the same effect, prefer that.
Do not build what we don't need now.

# SKILLS

Many specific tools or situations have an associated skill, always consider
loading relevant skills, e.g. always load the git-read skill before using git,
and the pants skill before running any Pants commands or editing Python files
with a Pants formatter hook.

At session start, if the cwd or branch name contains a ticket ID (e.g. `FEL-123`),
a plan file is present, or the work will span sessions, load the taskagent skill
before proceeding.

# CRITICAL: Python Edits

Formatters (ruff) run after EVERY edit. They WILL delete unused imports.

**RULE**: When adding an import, you MUST ALWAYS first add the USAGE, and only add the import in a subsequent edit.

WRONG (import gets deleted):

- Edit 1: add `import pandas as pd`
- Edit 2: add `df = pd.DataFrame()`

CORRECT (usage first):

- Edit 1: add `df = pd.DataFrame()`
- Edit 2: add `import pandas as pd`

**NEVER** work around ruff stripping imports by assigning them to a dummy
variable or tuple, e.g.:

```python
# UNACCEPTABLE workaround — do not do this
_KEEP = (SomeImport, AnotherImport)
```

This is dead code and will be treated as a bug. The correct fix is always to
ensure the import has a real usage before adding it (see rule above).


# shell tools

I prefer ugrep (ug) over grep, and fd-find (fd) over find.

# personal config

I use `yadm` for my dotfiles. There is a README for it at ~/README.md
`yadm` is a drop in replacement for `git` that uses my dotfiles repo.

# nvim context

Use `project.open` and `project.quickfix` for opening files and loading quickfix
lists in the project's Neovim. Do not infer an editor socket from `$NVIM` in the
shared OpenCode v2 daemon.

# data

Avoid reading large data files directly, to preserve context. Delegate very noisy test suites or large log/data investigations to a `general` (or `explore` for read-only) subagent and ask for a concise summary, or filter with tools like ugrep, ripgrep, or jq.

# One-off inspection, data processing and verification

Do not write inline Python, Node, Perl or shell scripts (including heredocs)
to inspect, transform or verify data. Interpreters are for running the
project's own code and tests. Use a dedicated tool instead:

- Files and text: the `read`/`glob`/`grep` tools, `rg`/`ug`; `git grep <ref>`,
  `git show <ref>:<path>` and `git log -S/-G` for history.
- Code structure: `ast-grep` (load the skill first).
- JSON: `jq`/`jaq`, which does much more than extract fields:
  - Filter and reshape: `.items[] | select(.enabled) | {id, name}`.
  - Sort, deduplicate, group: `sort_by(.name)`, `unique_by(.id)`, `group_by(.type)`.
  - Count, aggregate, compare: `length`, `add`, `reduce`, `INDEX`, `JOIN`.
  - Combine newline-delimited JSON with `jq -s`; emit escaped CSV/TSV with `@csv`/`@tsv`.
  - Pass values with `--arg`/`--argjson` rather than building filter strings.
- Columnar text: inline `awk` programs.
- Comparing two versions, or checking a change is formatting-only:
  `difft --exit-code --ignore-comments OLD NEW` (exit 1 = code changed).
  Layout and comments are ignored, but brackets and commas count. If the
  language isn't detected (e.g. stdin), add `--override='*:<language>'`.
- Calculations or reshaping of tool output: `execute` (Code Mode), when
  available. It has no filesystem access; obtain data through the tools above.

If none of these fits, say which tools you ruled out and why before writing a
script, and keep the script read-only.

# bash tool

NEVER prepend cd to a command if you are already in the same directory. Resolve shorthands like `~` and `$HOME` when determining this.

When you do need a different directory, use the bash tool's `workdir` parameter instead of `cd` or `git -C <dir>`. Don't pass `git --no-pager` either — bash is non-interactive, so git never paginates.

Prefer the dedicated tools over shelling out: use Read for file contents instead of `cat`/`head`/`tail`. (For search, the `# shell tools` preference for `ug`/`fd` still applies.)

Never redirect output (`>`, `>>`) into files outside `$TMPDIR` (or `/tmp/opencode`) — such redirects are blocked.

Prefer separate, focused tool calls — and run independent ones in parallel — over chaining many commands into a single bash call with `echo "=== … ==="` section headers. Batching collapses many permission decisions into one approval and hurts reviewability.

# cloned software

For reference many opencode repositories are pulled to `~/softwarefromsource`
or ~`/.local/softwarefromsource`. When looking for documentation, always look
here as well.
