# Session Handoff

Capture durable state before this session compacts (or ends). Keep the response tight and concrete.

## 1. Flush durable learnings and misalignments

Review this session for durable facts worth keeping across compactions and future sessions:
- **LEARNING:** user preferences, codebase patterns, tool behavior, or gotchas discovered.
- **MISALIGNMENT:** wrong assumptions or dead ends that were corrected.

Write them to the durable store already in use for this work (with `YYYY-MM-DD:` prefix when appending to markdown):
- Existing plan file or `~/org/projects/<project>.md` (only if already used for this work — do not invent a new `PLAN.md`).
- Applicable repo docs if it is a general codebase rule.
- Active `+agent` taskagent task annotations, if taskagent was used.

If in Plan mode and a target store cannot be edited, include the exact lines to record in your summary below.

## 2. Taskagent (only if relevant)

If taskagent was used in this session or uncaptured offshoots came up:
- Load the `taskagent` skill and inspect relevant tasks directly (`taskagent +agent modified:today agentinfo`, `taskagent <uuid> info`).
- Park any uncaptured follow-ups or bugs noticed in passing with `taskagent add "..." +side_quest`.
- Checkpoint active `+agent` tasks whose state must survive: `taskagent <uuid> annotate "HANDOFF: <state>. NEXT: <next step>."`

Skip silently if taskagent was not used and there are no follow-ups to park.

## 3. Pre-compaction summary

End with a brief, high-signal block so compaction preserves exact state:
- **Done:** what shipped or was verified (commits, test results, files changed).
- **In flight:** current branch/worktree, uncommitted changes, open decisions or blockers.
- **Key decisions / gotchas:** anything the compacted session must not forget or re-litigate.
- **Next step:** the exact next action to take after compaction.
