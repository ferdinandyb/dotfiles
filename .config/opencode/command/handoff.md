---
description: Structured session handoff with learnings capture
---

# Session Handoff

Perform a structured handoff for the current session. This captures learnings, misalignments, and session state for future sessions.

## Steps

### 1. Identify the Plan File

Determine the plan file for this session:
- Check if an org/projects file was referenced - look for `plan file:` field
- If working in a repo, check for PLAN.md or similar in the repo root
- If no plan file exists, ask the user where to write the handoff

### 2. Summarize Learnings and Misalignments

From the conversation history, identify and summarize:

**Learnings** - New information acquired during the session:
- User preferences discovered
- Codebase patterns learned
- Correct approaches identified

**Misalignments** - Corrections that occurred:
- Wrong assumptions made
- Direction changes after user feedback
- Mistakes that needed fixing

### 3. If Taskagent Was Used

If taskagent was used during this session:

a) Load the taskagent skill and read relevant tasks directly. Use UUIDs from
this session, or find tasks modified today (filter by project when known):
```bash
taskagent +agent modified:today agentinfo
taskagent <uuid> info
```
Extract task progress and recorded LEARNING/MISALIGNMENT notes. Distinguish
this session's changes from other work done today.

b) Checkpoint active agent-owned tasks when state must survive:
```bash
taskagent <uuid> annotate "HANDOFF: <current state>. NEXT: <next step>."
```

### 4. Write to Plan File

Update the plan file with:

**## Learnings section** (create if doesn't exist):
- Add new learnings with date prefix
- Add misalignments with date prefix
- Format:
  ```markdown
  ## Learnings

  - YYYY-MM-DD: LEARNING: <description>
  - YYYY-MM-DD: MISALIGNMENT: <description>
  ```

**## Notes section** (or equivalent):
- Brief session summary (1-2 sentences on what was accomplished)
- High-level direction/goal alignment (are we on track?)

Do NOT put tactical next steps in the plan file - those belong in taskagent annotations.

### 5. Confirm Handoff

Report to the user:
- What was written to the plan file
- If taskagent: current task state
- Any outstanding items for next session
