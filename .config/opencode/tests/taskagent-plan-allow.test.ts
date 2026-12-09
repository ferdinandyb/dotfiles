import { Message } from "@opencode/ai"
import { expect, test } from "bun:test"
import plugin from "../plugins/taskagent-plan-allow"

test("Plan exceptions preserve cached history across modes without enqueueing input", async () => {
  let hook!: (event: any) => void
  await plugin.setup({
    session: {
      hook: async (_name: string, fn: typeof hook) => { hook = fn },
      synthetic: async () => { throw new Error("Context hooks must not enqueue input") },
    },
  } as any)
  const enter = Message.user("<system-reminder>\nYou are in Plan mode.\n</system-reminder>")
  const leave = Message.user("<system-reminder>\nYou are NO LONGER in Plan mode.\n</system-reminder>")
  const user = Message.user("Inspect the code")
  const prefix = [Message.user("Existing history"), enter]
  const event = {
    sessionID: "ses_fixture", agent: "plan", system: [{ type: "text", text: "Stable system prompt" }],
    messages: [...prefix, user],
  }
  const system = structuredClone(event.system)

  await hook(event)
  expect(event.system).toEqual(system)
  expect(event.messages.slice(0, prefix.length)).toEqual(prefix)
  expect(event.messages.at(-1)).toBe(user)
  const reminder = event.messages.at(-2)!.content[0]
  expect(reminder.type).toBe("text")
  if (reminder.type !== "text") throw new Error("Expected a text reminder")
  expect(reminder.text).toContain("remain forbidden in Plan Mode")
  const firstRequest = [...event.messages]

  await hook(event)
  expect(event.messages).toEqual(firstRequest)
  const history = [...prefix, user, Message.assistant("Analysis")]
  event.messages = [...history, Message.user("Continue")]
  await hook(event)
  expect(event.messages.slice(0, firstRequest.length)).toEqual(firstRequest)

  event.messages = [...prefix, user, Message.user(reminder.text), Message.assistant("Analysis")]
  const persistedHistory = [...event.messages]
  await hook(event)
  expect(event.messages).toEqual(persistedHistory)

  event.agent = "build"
  const buildHistory = [...history, leave, Message.user("Implement")]
  event.messages = [...buildHistory]
  await hook(event)
  expect(event.system).toEqual(system)
  expect(event.messages.slice(0, firstRequest.length)).toEqual(firstRequest)
  const buildRequest = [...event.messages]

  event.agent = "plan"
  event.messages = [...buildHistory, enter, user]
  await hook(event)
  expect(event.messages.slice(0, buildRequest.length)).toEqual(buildRequest)
  expect(event.messages.at(-2)).toEqual(Message.user(reminder.text))
  const reentryRequest = [...event.messages]
  await hook(event)
  expect(event.messages).toEqual(reentryRequest)

  event.messages = [Message.user("Compacted history"), enter]
  await hook(event)
  expect(event.messages).toEqual([Message.user("Compacted history"), enter, Message.user(reminder.text)])
  await hook(event)
  expect(event.messages).toHaveLength(3)
  expect(event.system).toEqual(system)

  event.agent = "build"
  event.messages = [user]
  await hook(event)
  expect(event.messages).toEqual([user])
})
