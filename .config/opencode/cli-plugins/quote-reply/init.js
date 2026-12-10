import { define, KEEP } from "opencode:plugin"
import { quoteReply } from "./quote.js"

export default define((setup) => {
  let normalSession
  setup.slot({ path: "prompt.footer" }, (_read, input) => {
    normalSession = input.prompt?.shell === false ? input.session_id : undefined
    return KEEP
  })

  function reply(host, openEditor) {
    const route = host.route()
    if (route.type !== "session" || route.id !== normalSession || !host.composer()?.focused) return

    const quote = quoteReply(host.messages(route.id), host.session(route.id)?.info.revert?.messageID)
    if (!quote) {
      host.toast({ variant: "info", message: "No assistant reply to quote" })
      return
    }

    host.dispatch("input.buffer.home")
    host.editComposer({ type: "insert", text: `${quote}\n\n` })
    if (openEditor) host.dispatch("prompt.editor")
  }

  setup.command(
    { name: "quote-reply.insert", title: "Quote last reply", keybind: "<leader>shift+e", scope: "base" },
    (host) => reply(host, false),
  )
  setup.command(
    { name: "quote-reply.open", title: "Quote last reply in editor", keybind: "<leader>e", scope: "base" },
    (host) => reply(host, true),
  )
})
