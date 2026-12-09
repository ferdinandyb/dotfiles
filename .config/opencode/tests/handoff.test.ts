import { expect, test } from "bun:test"
import { createHandoffPlugin, PROMPT_PATH } from "../plugins/handoff"

type Event =
  | { type: "session.execution.succeeded"; data: { sessionID: string } }
  | { type: "session.execution.failed"; data: { sessionID: string } }
  | { type: "session.execution.interrupted"; data: { sessionID: string } }

function createHarness() {
  const queue: Event[] = []
  let wake: (() => void) | undefined
  let closed = false
  const prompts: Array<Record<string, unknown>> = []
  const compacts: string[] = []
  let command: { name: string; execute: (input: any) => Promise<void> } | undefined

  const push = async (event: Event) => {
    queue.push(event)
    wake?.()
    wake = undefined
    await Bun.sleep(0)
    await Bun.sleep(0)
  }

  const ctx = {
    event: {
      subscribe({ signal }: { signal?: AbortSignal } = {}) {
        signal?.addEventListener("abort", () => {
          closed = true
          wake?.()
          wake = undefined
        })
        return {
          async *[Symbol.asyncIterator]() {
            while (!closed) {
              if (queue.length === 0) {
                await new Promise<void>((resolve) => {
                  wake = resolve
                })
                continue
              }
              yield queue.shift()!
            }
          },
        }
      },
    },
    command: {
      async transform(fn: (editor: { add: (def: any) => void }) => void) {
        fn({
          add(def) {
            command = def
          },
        })
      },
    },
    session: {
      async prompt(input: Record<string, unknown>) {
        prompts.push(input)
      },
      async compact({ sessionID }: { sessionID: string }) {
        compacts.push(sessionID)
      },
    },
  }

  return { ctx, prompts, compacts, push, getCommand: () => command! }
}

test("handoff loads handoff.md, appends focus, and compacts once on success", async () => {
  const harness = createHarness()
  const cleanup = await createHandoffPlugin(PROMPT_PATH).setup(harness.ctx as any)
  const cmd = harness.getCommand()
  expect(cmd.name).toBe("handoff")

  await cmd.execute({
    sessionID: "ses_1",
    prompt: { text: "focus on contour" },
    delivery: "steer",
  })
  expect(harness.prompts).toHaveLength(1)
  expect(harness.prompts[0].text).toContain("# Session Handoff")
  expect(harness.prompts[0].text).toContain("Additional focus: focus on contour")
  expect(harness.compacts).toEqual([])

  await harness.push({ type: "session.execution.succeeded", data: { sessionID: "ses_1" } })
  expect(harness.compacts).toEqual(["ses_1"])

  // Post-compaction completion must not loop.
  await harness.push({ type: "session.execution.succeeded", data: { sessionID: "ses_1" } })
  expect(harness.compacts).toEqual(["ses_1"])

  // Interrupted or failed handoff must not compact a later turn.
  await cmd.execute({ sessionID: "ses_2", prompt: { text: "" }, delivery: "steer" })
  await harness.push({ type: "session.execution.interrupted", data: { sessionID: "ses_2" } })
  await harness.push({ type: "session.execution.succeeded", data: { sessionID: "ses_2" } })
  expect(harness.compacts).toEqual(["ses_1"])

  await cmd.execute({ sessionID: "ses_3", prompt: { text: "" }, delivery: "steer" })
  await harness.push({ type: "session.execution.failed", data: { sessionID: "ses_3" } })
  await harness.push({ type: "session.execution.succeeded", data: { sessionID: "ses_3" } })
  expect(harness.compacts).toEqual(["ses_1"])

  await cleanup?.()
})
