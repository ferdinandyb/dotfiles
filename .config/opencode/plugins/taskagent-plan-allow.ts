import { Plugin } from "@opencode/plugin"

const EXCEPTION =
  "Exception: Read-only `taskagent` commands (list, info, ready, etc.) are allowed in Plan mode. You may run `taskagent add ...` when it matches the user's intent. All other `taskagent` mutations remain forbidden in Plan mode."

export default Plugin.define({
  id: "taskagent-plan-allow",
  async setup(ctx) {
    await ctx.agent.transform((editor) => {
      if (!editor.get("plan")) return
      editor.update("plan", (agent) => {
        if (agent.instructions && typeof agent.instructions === "object") {
          agent.instructions.selected += `\n\n${EXCEPTION}`
        }
      })
    })
  },
})
