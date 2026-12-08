import { Plugin } from "@opencode/plugin"
import path from "node:path"
import {
  addComment,
  comments,
  ensureNvim,
  inventory,
  openFile,
  resolveReview,
  setQuickfix,
  show,
  worktree,
  type QuickfixItem,
  type ReviewCommentInput,
} from "../../../.local/lib/project-tools"

export default Plugin.define({
  id: "project-tools",
  async setup(ctx) {
    const socket = typeof ctx.options.tmuxSocket === "string" ? ctx.options.tmuxSocket : undefined
    const origin = (sessionID: string) => {
      try {
        const clients = inventory(socket, "opencode").filter(
          target => (target.sessionID === sessionID || target.rootSessionID === sessionID) && target.serverPID === process.pid,
        )
        return clients[0]?.pane
      } catch {
        return undefined
      }
    }

    await ctx.tool.transform(editor => {
      editor.namespace({
        name: "project",
        description: "Worktree-aware editor and review actions. Tool associations are resolved mechanically, never chosen by the model.",
      })

      editor.add({
        name: "open",
        description: "Open an existing regular file in the project's Neovim (finding or spawning it in tmux), optionally at a line. Never edits or saves buffers.",
        options: { namespace: "project", permission: "project_open" },
        input: {
          type: "object",
          properties: {
            file: { type: "string", minLength: 1 },
            line: { type: "integer", minimum: 1 },
          },
          required: ["file"],
          additionalProperties: false,
        },
        execute: async (input, context) => {
          const session = await ctx.session.get({ sessionID: context.sessionID })
          if (session.parentID) throw new Error("Editor actions are only available to root sessions")
          const { file, line } = input as { file: string; line?: number }
          const resolved = path.resolve(session.location.directory, file)
          const target = await ensureNvim(socket, session.location.directory, origin(session.id))
          openFile(socket, target, resolved, line)
          return { content: `Opened ${file}${line ? `:${line}` : ""} in ${target.pane}` }
        },
      })

      editor.add({
        name: "quickfix",
        description: "Populate a quickfix list in the project's Neovim (finding or spawning it in tmux) with validated file locations.",
        options: { namespace: "project", permission: "project_quickfix" },
        input: {
          type: "object",
          properties: {
            title: { type: "string" },
            open: { type: "boolean" },
            items: {
              type: "array",
              minItems: 1,
              items: {
                type: "object",
                properties: {
                  file: { type: "string", minLength: 1 },
                  line: { type: "integer", minimum: 1 },
                  col: { type: "integer", minimum: 1 },
                  text: { type: "string" },
                  type: { type: "string", enum: ["E", "W", "I", "N"] },
                },
                required: ["file", "text"],
                additionalProperties: false,
              },
            },
          },
          required: ["items"],
          additionalProperties: false,
        },
        execute: async (input, context) => {
          const session = await ctx.session.get({ sessionID: context.sessionID })
          if (session.parentID) throw new Error("Editor actions are only available to root sessions")
          const { items, title, open } = input as { items: QuickfixItem[]; title?: string; open?: boolean }
          const resolvedItems = items.map(item => ({
            ...item,
            file: path.resolve(session.location.directory, item.file),
          }))
          const target = await ensureNvim(socket, session.location.directory, origin(session.id))
          const { loaded, skipped } = setQuickfix(socket, target, resolvedItems, title || "OpenCode", open !== false)
          const skippedNote = skipped.length ? ` (skipped ${skipped.length} invalid: ${skipped.join(", ")})` : ""
          return { content: `Loaded ${loaded} quickfix item${loaded === 1 ? "" : "s"} in ${target.pane}${skippedNote}` }
        },
      })

      editor.add({
        name: "review",
        description: "Open or focus a full-screen tuicr review for this session's current worktree, or an explicitly supplied directory.",
        options: { namespace: "project", permission: "project_review" },
        input: {
          type: "object",
          properties: { directory: { type: "string", minLength: 1 } },
          additionalProperties: false,
        },
        execute: async (input, context) => {
          const session = await ctx.session.get({ sessionID: context.sessionID })
          if (session.parentID) throw new Error("Review launch is only available to root sessions")
          const directory = path.resolve(session.location.directory, (input as { directory?: string }).directory || ".")
          const target = show(socket, "tuicr", directory, origin(session.id))
          return { content: `Review opened in ${target.pane} for ${worktree(directory)}` }
        },
      })

      editor.add({
        name: "review_comments",
        description: "Read comments from the active (or most recently associated) tuicr review for this worktree, including after tuicr closes.",
        options: { namespace: "project", permission: "project_review_comments" },
        input: {
          type: "object",
          properties: { directory: { type: "string", minLength: 1 } },
          additionalProperties: false,
        },
        execute: async (input, context) => {
          const session = await ctx.session.get({ sessionID: context.sessionID })
          if (session.parentID) throw new Error("Review association belongs to the root session")
          const directory = path.resolve(session.location.directory, (input as { directory?: string }).directory || ".")
          const ref = resolveReview(socket, directory, origin(session.id))
          return { content: JSON.stringify({ ...ref, comments: comments(ref.session_file) }) }
        },
      })

      editor.add({
        name: "review_add",
        description: "Add a review comment to the active tuicr review session for this worktree.",
        options: { namespace: "project", permission: "project_review_add" },
        input: {
          type: "object",
          properties: {
            content: { type: "string", minLength: 1 },
            file: { type: "string", minLength: 1 },
            line: { type: "integer", minimum: 1 },
            end_line: { type: "integer", minimum: 1 },
            side: { type: "string", enum: ["old", "new"] },
            type: { type: "string", minLength: 1 },
            username: { type: "string", minLength: 1 },
            directory: { type: "string", minLength: 1 },
          },
          required: ["content"],
          additionalProperties: false,
        },
        execute: async (input, context) => {
          const session = await ctx.session.get({ sessionID: context.sessionID })
          if (session.parentID) throw new Error("Review comments belong to the root session")
          const { directory: rawDir, ...comment } = input as ReviewCommentInput & { directory?: string }
          const directory = path.resolve(session.location.directory, rawDir || ".")
          const ref = resolveReview(socket, directory, origin(session.id), { activeOnly: true })
          const added = addComment(ref.session_file, { ...comment, username: comment.username || "OpenCode" })
          return { content: JSON.stringify({ session: ref, comment: added }) }
        },
      })
    })
  },
})
