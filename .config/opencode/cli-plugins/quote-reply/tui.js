// @ts-check
import { Plugin } from "@opencode/plugin/tui"
import { quoteReply } from "./quote.js"

export default Plugin.define({
  id: "quote-reply",
  setup(ctx) {
    return ctx.ui.slot({
      append: "prompt.footer",
      render(prompt) {
        /** @param {boolean} openEditor */
        function reply(openEditor) {
          const sessionID = prompt.sessionID
          const input = ctx.renderer.currentFocusedEditor
          // ponytail: identify the host prompt by its clipboard hook until the TUI exposes draft insertion.
          if (!sessionID || !input || !("getClipboardText" in input)) return false
          if (!ctx.keymap.commands().some((command) => command.id === "prompt.editor")) return false

          const quote = quoteReply(
            ctx.data.session.message.list(sessionID),
            ctx.data.session.get(sessionID)?.revert?.messageID,
          )
          if (!quote) {
            ctx.ui.toast.show({ message: "No assistant reply to quote" })
            return
          }

          input.gotoBufferHome()
          input.insertText(`${quote}\n\n`)
          if (!openEditor) return
          // Let the composer's content-change handler run before the editor reads the draft.
          queueMicrotask(() => {
            if (ctx.renderer.currentFocusedEditor === input) ctx.keymap.dispatch("prompt.editor")
          })
        }

        ctx.keymap.layer(() => ({
          enabled: () => Boolean(prompt.sessionID) && prompt.mode === "normal",
          commands: [
            {
              id: "quote-reply.insert",
              title: "Quote last reply",
              bind: "<leader>shift+e",
              run: () => reply(false),
            },
            {
              id: "quote-reply.open",
              title: "Quote last reply in editor",
              bind: "<leader>e",
              run: () => reply(true),
            },
          ],
        }))
        return null
      },
    })
  },
})
