/**
 * @param {readonly import("@opencode/client").SessionMessageInfo[]} messages
 * @param {string} [revertID]
 */
export function quoteReply(messages, revertID) {
  const end = messages.findIndex((message) => message.id === revertID)
  for (let index = (end < 0 ? messages.length : end) - 1; index >= 0; index--) {
    const message = messages[index]
    if (message.type !== "assistant") continue
    const text = message.content.filter((part) => part.type === "text").map((part) => part.text).join("\n")
    if (text.trim()) return text.replace(/\r\n?/g, "\n").replace(/^/gm, "> ")
  }
}
