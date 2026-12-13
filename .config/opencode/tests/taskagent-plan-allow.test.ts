import { Agent, type Plugin } from "@opencode/plugin"
import { expect, test } from "bun:test"
import plugin from "../plugins/taskagent-plan-allow"

test("adds the taskagent exception to Plan's selected instructions only", async () => {
  const plan = {
    ...Agent.Info.default(Agent.ID.make("plan")),
    system: "Stable system prompt",
    instructions: {
      selected: "You are in Plan mode.",
      unselected: "You are no longer in Plan mode.",
    },
  }
  const build = Agent.Info.default(Agent.ID.make("build"))
  const agents = new Map<string, typeof build>([
    [plan.id, plan],
    [build.id, build],
  ])
  const originalPlan = structuredClone(plan)
  const originalBuild = structuredClone(build)

  await plugin.setup({
    agent: {
      async transform(apply) {
        apply({
          list: () => [...agents.values()],
          get: (id) => agents.get(id),
          default: () => {},
          update(id, edit) {
            const agent = agents.get(id)
            if (!agent) throw new Error(`Unexpected agent: ${id}`)
            edit(agent)
          },
          remove: () => {},
        })
        return { dispose: async () => {} }
      },
    },
  } as Plugin.Context)

  const selected = plan.instructions.selected
  expect(selected.startsWith(`${originalPlan.instructions.selected}\n\n`)).toBe(true)
  expect(selected).toContain("Read-only `taskagent` commands")
  expect(selected).toContain("`taskagent add ...`")
  expect(selected).toContain("mutations remain forbidden in Plan mode")
  expect(plan).toEqual({ ...originalPlan, instructions: { ...originalPlan.instructions, selected } })
  expect(build).toEqual(originalBuild)
})
