import { Message } from "@opencode/ai"
import { Plugin } from "@opencode/plugin"

const REMINDER = "<system-reminder>\nException: Read-only taskagent commands (list, info, ready, etc.) and `taskagent add ...` are allowed in Plan Mode. Other taskagent mutations (modify, done, start, stop, delete) remain forbidden in Plan Mode.\n</system-reminder>"

export default Plugin.define({
  id: "taskagent-plan-allow",
  async setup(ctx) {
    await ctx.session.hook("context", (event) => {
      let reminded = false
      for (let i = event.messages.length - 1; i >= 0; i--) {
        const message = event.messages[i]
        if (message.role !== "user") continue
        if (message.content.some((part) => part.type === "text" && part.text === REMINDER)) reminded = true
        if (!message.content.some((part) =>
          part.type === "text" && part.text.startsWith("<system-reminder>\nYou are in Plan mode."),
        )) continue
        if (!reminded) event.messages.splice(i + 1, 0, Message.user(REMINDER))
        reminded = false
      }
    })
  },
})
