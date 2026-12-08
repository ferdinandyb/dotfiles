import { Plugin } from "@opencode/plugin/tui"
import { createEffect } from "solid-js"
import { spawnSync } from "node:child_process"
import { deriveSessionStatus, extractTmuxLabel, resolveTmuxPane } from "../../plugins/lib/tmux-title-label"
import { publish, safeWorktree, syncWorktreeTitles, tmuxSocket, unpublish } from "../../../../.local/lib/project-tools"

export default Plugin.define({
  id: "tmux-title",
  async setup(ctx) {
    const pane = resolveTmuxPane()
    if (!pane) return
    const socket = tmuxSocket()
    let serverPID: number | undefined
    try { serverPID = (await ctx.client.server.info()).pid } catch {}
    let lastLabel: string | null | undefined
    let lastStatus: string | null | undefined
    let lastContext: string | undefined
    let directory: string | undefined
    let root: string | undefined

    const sync = (title?: string, status?: string) => {
      const label = extractTmuxLabel(title)
      const currentStatus = status || null
      if (label === lastLabel && currentStatus === lastStatus) return
      const labelChanged = label !== lastLabel
      lastLabel = label
      lastStatus = currentStatus

      spawnSync(
        "tmux",
        [
          ...(label
            ? ["set-option", "-p", "-t", pane, "@opencode_title", label]
            : ["set-option", "-p", "-u", "-t", pane, "@opencode_title"]),
          ";",
          ...(currentStatus
            ? ["set-option", "-p", "-t", pane, "@opencode_status", currentStatus]
            : ["set-option", "-p", "-u", "-t", pane, "@opencode_status"]),
          ";",
          "if-shell",
          "-t",
          pane,
          "-F",
          "#{automatic-rename}",
          `set-window-option -t ${pane} automatic-rename on`,
          ";",
          "refresh-client",
          "-S",
        ],
        { stdio: "ignore" },
      )
      if (labelChanged && root) {
        const targetRoot = root
        setTimeout(() => {
          try { syncWorktreeTitles(socket, targetRoot) } catch {}
        }, 0)
      }
    }

    const dispose = ctx.ui.slot({
      append: "app",
      render: () => {
        createEffect(() => {
          const route = ctx.ui.router.current()
          const displayed = route.type === "session" ? ctx.data.session.get(route.sessionID) : undefined
          const rootID = route.type === "session" ? ctx.data.session.root(route.sessionID) : undefined
          const currentDirectory = displayed?.location.directory ?? ctx.location?.directory ?? ctx.data.location.default()?.directory
          if (currentDirectory && currentDirectory !== directory) {
            directory = currentDirectory
            root = safeWorktree(currentDirectory) ?? currentDirectory
          }
          if (directory && root) {
            const context = {
              pid: process.pid,
              serverPID,
              worktree: root,
              directory,
              sessionID: displayed?.id ?? null,
              rootSessionID: rootID ?? displayed?.id ?? null,
              parentID: displayed?.parentID,
            }
            const encoded = JSON.stringify(context)
            if (encoded !== lastContext) {
              try {
                publish(socket, pane, "opencode", context)
                lastContext = encoded
              } catch {}
            }
          }
          if (route.type !== "session" || !rootID) {
            sync()
            return
          }
          const session = ctx.data.session.get(rootID)
          const members = ctx.data.session.family(rootID)
          const status = deriveSessionStatus(rootID, members, ctx.data.session)
          sync(session?.title, status)
        })
        return null
      },
    })

    return () => {
      dispose()
      try { unpublish(socket, pane, "opencode", process.pid) } catch {}
      sync()
    }
  },
})
