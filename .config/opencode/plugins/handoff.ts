import { Plugin } from "@opencode/plugin"
import fsp from "node:fs/promises"
import path from "node:path"

export const PROMPT_PATH = path.join(import.meta.dirname, "handoff.md")

export function createHandoffPlugin(promptPath = PROMPT_PATH) {
  return Plugin.define({
    id: "handoff",
    async setup(ctx) {
      const pending = new Set<string>()
      const controller = new AbortController()

      void (async () => {
        try {
          for await (const event of ctx.event.subscribe({ signal: controller.signal })) {
            if (event.type === "session.execution.succeeded") {
              if (pending.delete(event.data.sessionID)) {
                await ctx.session.compact({ sessionID: event.data.sessionID }).catch(() => {})
              }
            } else if (event.type === "session.execution.failed" || event.type === "session.execution.interrupted") {
              pending.delete(event.data.sessionID)
            }
          }
        } catch {
          // Subscription ended when the plugin unloaded or reloaded.
        }
      })()

      await ctx.command.transform((editor) => {
        editor.add({
          name: "handoff",
          description: "Capture learnings/state from handoff.md, then compact the session",
          async execute(input) {
            const template = (await fsp.readFile(promptPath, "utf8")).trim()
            const extra = input.prompt.text.trim()
            const text = extra ? `${template}\n\nAdditional focus: ${extra}` : template

            pending.add(input.sessionID)
            try {
              await ctx.session.prompt({
                ...input.prompt,
                sessionID: input.sessionID,
                text,
                delivery: input.delivery,
              })
            } catch (error) {
              pending.delete(input.sessionID)
              throw error
            }
          },
        })
      })

      return () => {
        controller.abort()
        pending.clear()
      }
    },
  })
}

export default createHandoffPlugin()
