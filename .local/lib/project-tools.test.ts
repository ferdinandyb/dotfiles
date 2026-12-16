import { expect, test } from "bun:test"
import { spawnSync } from "node:child_process"
import { copyFileSync, mkdtempSync, mkdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs"
import { homedir, tmpdir } from "node:os"
import path from "node:path"
import {
  addComment,
  choices,
  comments,
  directoryForPane,
  ensureNvim,
  inventory,
  openFile,
  processStamp,
  publish,
  remember,
  resolve,
  resolveReview,
  setQuickfix,
  show,
  syncWorktreeTitles,
  tmux,
  worktree,
} from "./project-tools"
import projectToolsPlugin from "../../.config/opencode/plugins/project-tools"

test("isolated tmux: editor handoff, pinned cross-repo opens, tie-break, title pairing, quickfix, hookless tuicr, and fallbacks", async () => {
  const temp = realpathSync(mkdtempSync(path.join(tmpdir(), "opencode-project-tools-")))
  const socket = path.join(temp, "tmux.sock")
  const a = path.join(temp, "checkout a 'quoted'")
  const b = path.join(temp, "checkout-b")
  const config = path.join(temp, "config")
  const file = path.join(a, "file 'quoted'.txt")
  const fileB = path.join(b, "spawned.txt")
  const editorSocket = path.join(temp, "nvim.sock")
  const wrapper = path.join(homedir(), "bin/tuicr-editor")
  const snapshotDir = path.join(realpathSync(tmpdir()), "tuicr", "snapshots", `test-${process.pid}`)
  const snapshotFile = path.join(snapshotDir, "pr-snap.txt")
  const git = (args: string[], cwd: string) => {
    const result = spawnSync("git", args, { cwd, encoding: "utf8" })
    if (result.status !== 0) throw new Error(result.stderr)
  }
  const wait = async <T>(fn: () => T | undefined) => {
    for (let attempt = 0; attempt < 100; attempt++) {
      const value = fn()
      if (value) return value
      await Bun.sleep(100)
    }
    throw new Error("Timed out waiting for isolated tool state")
  }
  const remote = (expression: string) => {
    const result = spawnSync("nvim", ["--server", editorSocket, "--remote-expr", expression], { encoding: "utf8", timeout: 5000 })
    if (result.status !== 0) throw new Error(result.stderr)
    return result.stdout.trim()
  }
  const panePid = (pane: string) => Number(tmux(socket, ["display-message", "-p", "-t", pane, "#{pane_pid}"]))

  const origHome = process.env.HOME
  const origXdgData = process.env.XDG_DATA_HOME
  try {
    mkdirSync(a)
    mkdirSync(b)
    mkdirSync(snapshotDir, { recursive: true })
    const fakeOpencode = path.join(temp, "opencode")
    copyFileSync(Bun.which("sleep")!, fakeOpencode)
    git(["init", "--quiet"], a)
    git(["init", "--quiet"], b)
    writeFileSync(file, "first\nsecond\nthird\n")
    writeFileSync(fileB, "alpha\nbeta\n")
    writeFileSync(snapshotFile, "snap-1\nsnap-2\n")
    git(["add", "--", path.basename(file)], a)
    git(["-c", "user.name=Project tools test", "-c", "user.email=project-tools@example.invalid", "commit", "--quiet", "-m", "fixture"], a)
    writeFileSync(file, "first\nsecond changed\nthird\n")
    expect(worktree(a)).toBe(a)
    expect(worktree(b)).toBe(b)

    const base = spawnSync("tmux", ["-f", "/dev/null", "-S", socket, "new-session", "-d", "-s", "tools", "-c", a, "sleep", "60"], { encoding: "utf8" })
    if (base.status !== 0) throw new Error(base.stderr)
    const shell = tmux(socket, ["list-panes", "-F", "#{pane_id}"])
    tmux(socket, ["new-session", "-d", "-s", "other", "-c", a, fakeOpencode, "60"])
    const otherSessionPane = tmux(socket, ["list-panes", "-t", "other", "-F", "#{pane_id}"])

    const lua = `vim.opt.runtimepath:prepend(${JSON.stringify(path.join(homedir(), ".vim"))}); vim.opt.runtimepath:append(${JSON.stringify(path.join(homedir(), ".local/share/nvim/plugged/opencode.nvim"))}); require('project_tools').setup()`
    const editorPane = tmux(socket, [
      "new-window", "-d", "-P", "-F", "#{pane_id}", "-t", "tools:", "-c", a,
      "nvim", "--headless", "-u", "NONE", "--listen", editorSocket, "-c", `lua ${lua}`,
    ])
    const editor = await wait(() => inventory(socket, "nvim").find(target => target.pane === editorPane))

    // 1. Open file (including external files in the pinned editor), directory guard, and unconditional PR snapshot read-only mode.
    openFile(socket, editor, file, 2)
    expect(remote("expand('%:p')")).toBe(file)
    expect(remote("line('.')")).toBe("2")
    openFile(socket, editor, fileB, 2)
    expect(remote("expand('%:p')")).toBe(fileB)
    expect(remote("line('.')")).toBe("2")
    expect(remote("&readonly")).toBe("0")
    expect(remote("&modifiable")).toBe("1")
    // Simulating vim-rooter :cd into b must not re-associate the pinned editor or break @this paths.
    remote(`execute('cd ' . fnameescape(${JSON.stringify(b)}))`)
    expect(remote("luaeval(\"require('project_tools').root()\")")).toBe(a)
    expect(inventory(socket, "nvim").find(target => target.pane === editorPane)?.worktree).toBe(a)
    expect(remote("luaeval(\"require('opencode.context').format({ buf = 0, rel = vim.fn.getcwd() })\")")).toBe(fileB)
    expect(() => openFile(socket, editor, a)).toThrow("regular files")
    openFile(socket, editor, snapshotFile, 2)
    expect(remote("expand('%:p')")).toBe(snapshotFile)
    expect(remote("&readonly")).toBe("1")
    expect(remote("&modifiable")).toBe("0")
    openFile(socket, editor, file, 2)
    expect(remote("luaeval(\"require('opencode.context').format({ buf = 0, rel = vim.fn.getcwd() })\")")).toBe(path.basename(file))

    // Starting Neovim with a file argument from repo b while cwd is a pins to b.
    const argRootRes = spawnSync("nvim", [
      "--headless", "-u", "NONE", "--cmd", `set rtp^=${path.join(homedir(), ".vim")}`,
      fileB, "-c", "lua require('project_tools').setup(); print('ARG_ROOT=' .. require('project_tools').root())", "-c", "qa!",
    ], {
      cwd: a,
      encoding: "utf8",
      env: { ...process.env, TMUX: `${socket},1,0`, TMUX_PANE: shell, PROJECT_TOOLS_TMUX_SOCKET: socket },
      timeout: 5000,
    })
    expect(argRootRes.status, argRootRes.stderr + argRootRes.stdout).toBe(0)
    expect(argRootRes.stdout + argRootRes.stderr).toContain(`ARG_ROOT=${b}`)

    // 2. Quickfix allows external regular files, skips missing & snapshot paths, and M.open leaves :copen split cleanly.
    const qfRes = setQuickfix(
      socket,
      editor,
      [
        { file, line: 3, col: 2, text: "finding on line 3", type: "E" },
        { file: path.join(a, "does-not-exist.txt"), line: 1, text: "stale" },
        { file: snapshotFile, line: 1, text: "snapshot" },
        { file: fileB, line: 1, text: "other worktree" },
      ],
      "Test QF",
      true,
    )
    expect(qfRes.loaded).toBe(2)
    expect(qfRes.skipped).toHaveLength(2)
    expect(remote("&buftype")).toBe("quickfix")
    openFile(socket, editor, file, 1)
    expect(remote("&buftype")).toBe("")
    expect(remote("expand('%:p')")).toBe(file)
    expect(remote("line('.')")).toBe("1")
    remote("execute('cclose')")

    // 3. Tie-break order: same tmux session beats other session; remembered binding beats same session.
    const ocSameSession = tmux(socket, ["new-window", "-d", "-P", "-F", "#{pane_id}", "-t", "tools:", "-c", a, fakeOpencode, "60"])
    publish(socket, ocSameSession, "opencode", {
      pid: panePid(ocSameSession), serverPID: 123, worktree: a, directory: a,
      sessionID: "ses_child", rootSessionID: "ses_same", parentID: "ses_same",
    })
    publish(socket, otherSessionPane, "opencode", {
      pid: panePid(otherSessionPane), serverPID: 123, worktree: a, directory: a,
      sessionID: "ses_other", rootSessionID: "ses_other",
    })
    publish(socket, shell, "opencode", { pid: panePid(ocSameSession), worktree: a })
    expect(choices(socket, "opencode", a, editorPane).candidates).toHaveLength(2)
    publish(socket, shell, "opencode", { pid: panePid(shell), worktree: a })
    expect(choices(socket, "opencode", a, editorPane).candidates).toHaveLength(2)
    expect(choices(socket, "opencode", a, editorPane).selected?.pane).toBe(ocSameSession)
    const otherTarget = inventory(socket, "opencode").find(t => t.pane === otherSessionPane)!
    remember(socket, editorPane, otherTarget)
    expect(choices(socket, "opencode", a, editorPane).selected?.pane).toBe(otherSessionPane)
    expect(resolve(socket, "opencode", a, editorPane, ocSameSession).rootSessionID).toBe("ses_same")

    // Verify project_tools.lua unwraps OpenCode v2 { data = ... } envelope.
    const resolveLua = `(function()
      local server = require('opencode.server')
      local promise = require('opencode.promise')
      server.request = function(_, route)
        if route == '/api/info' then return promise.resolve({ pid = 123 }) end
        if route == '/api/session/ses_same' then return promise.resolve({ data = { id = 'ses_same', location = { directory = ${JSON.stringify(a)} } } }) end
        return promise.reject('unexpected route: ' .. tostring(route))
      end
      server:resolve_session():next(function(session) vim.g.project_resolved = session.id end):catch(function(err) vim.g.project_resolved = 'ERR:' .. tostring(err) end)
      return 1
    end)()`
    remote(`luaeval(${JSON.stringify(resolveLua)})`)
    await wait(() => remote("get(g:, 'project_resolved', '')") || undefined)
    expect(remote("g:project_resolved")).toBe("ses_same")
    tmux(socket, ["kill-pane", "-t", otherSessionPane])

    // Moving session to worktree b moves its lookup cleanly; worktree a auto-creates via POST /api/session.
    publish(socket, ocSameSession, "opencode", { pid: panePid(ocSameSession), serverPID: 123, worktree: b, directory: b, sessionID: "ses_same", rootSessionID: "ses_same" })
    expect(directoryForPane(socket, ocSameSession)).toBe(b)
    expect(choices(socket, "opencode", a, editorPane).candidates).toHaveLength(0)

    const createLua = `(function()
      local server = require('opencode.server')
      local promise = require('opencode.promise')
      server.request = function(_, route, method, body)
        if route == '/api/info' then return promise.resolve({ pid = 123 }) end
        if route == '/api/session' and method == 'POST' then
          return promise.resolve({ data = { id = 'ses_created', location = body.location } })
        end
        return promise.reject('unexpected route: ' .. tostring(route))
      end
      server:resolve_session():next(function(session) vim.g.project_created = session.id end):catch(function(err) vim.g.project_created = 'ERR:' .. tostring(err) end)
      return 1
    end)()`
    remote(`luaeval(${JSON.stringify(createLua)})`)
    await wait(() => remote("get(g:, 'project_created', '')") || undefined)
    expect(remote("g:project_created")).toBe("ses_created")

    // Window rename & move preserve editor identity.
    tmux(socket, ["rename-window", "-t", editorPane, "arbitrary-label"])
    tmux(socket, ["move-window", "-s", editorPane, "-t", "tools:9"])
    expect(resolve(socket, "nvim", a).pane).toBe(editorPane)

    // 4. tuicr-editor: routes +3 into tmux Neovim, AND falls back both outside tmux and inside tmux on failure without stealing focus.
    const routeRes = spawnSync(wrapper, ["+3", file], {
      encoding: "utf8",
      env: { ...process.env, TMUX: `${socket},1,0`, TMUX_PANE: shell, PROJECT_TOOLS_TMUX_SOCKET: socket },
    })
    expect(routeRes.status, routeRes.stderr).toBe(0)
    expect(remote("line('.')")).toBe("3")

    const fallbackLog = path.join(temp, "fallback.log")
    const fakeEditor = path.join(temp, "nvim")
    writeFileSync(fakeEditor, `#!/bin/sh\nprintf '%s\\n' "$@" > ${JSON.stringify(fallbackLog)}\n`, { mode: 0o755 })

    // In-tmux fallback (dirty buffer + autowrite causes project-tools editor to fail -> fallback runs while keeping focus on shell pane).
    remote("execute('setlocal modified | set autowrite')")
    tmux(socket, ["select-window", "-t", shell])
    const shellWin = tmux(socket, ["display-message", "-p", "-t", shell, "#{window_id}"])
    const inTmuxFb = spawnSync(wrapper, ["+2", file], {
      encoding: "utf8",
      env: { ...process.env, EDITOR: fakeEditor, TMUX: `${socket},1,0`, TMUX_PANE: shell, PROJECT_TOOLS_TMUX_SOCKET: socket },
    })
    expect(inTmuxFb.status, inTmuxFb.stderr).toBe(0)
    expect(readFileSync(fallbackLog, "utf8").trim().split("\n")).toEqual(["+2", file])
    expect(tmux(socket, ["display-message", "-p", "-t", "tools", "#{window_id}"])).toBe(shellWin)
    expect(remote("&modified")).toBe("1")
    remote("execute('setlocal nomodified | set noautowrite')")

    // Outside tmux, fall back to nvim if EDITOR points back to the wrapper.
    const envNoTmux = { ...process.env, EDITOR: wrapper, PATH: `${temp}${path.delimiter}${process.env.PATH}` }
    delete envNoTmux.TMUX
    delete envNoTmux.TMUX_PANE
    delete envNoTmux.PROJECT_TOOLS_TMUX_SOCKET
    const fbRes = spawnSync(wrapper, ["+1", file], { encoding: "utf8", env: envNoTmux, timeout: 5000 })
    expect(fbRes.status, fbRes.stderr).toBe(0)
    expect(readFileSync(fallbackLog, "utf8").trim().split("\n")).toEqual(["+1", file])

    // 5. Auto-spawn Neovim (single-flight concurrent calls!) + title follows the calling OpenCode pane (not the first window) + empty-buffer quickfix opens first hit.
    const ocSecond = tmux(socket, ["new-window", "-d", "-P", "-F", "#{pane_id}", "-t", "tools:", "-c", b, fakeOpencode, "60"])
    publish(socket, ocSecond, "opencode", { pid: panePid(ocSecond), serverPID: 123, worktree: b, directory: b, sessionID: "ses_plan", rootSessionID: "ses_plan" })
    tmux(socket, ["set-option", "-p", "-t", ocSameSession, "@opencode_title", "pr-14418"])
    tmux(socket, ["set-option", "-p", "-t", ocSecond, "@opencode_title", "plan-cont"])
    const [spawned1, spawned2] = await Promise.all([ensureNvim(socket, b, ocSecond), ensureNvim(socket, b, ocSecond)])
    expect(spawned1.pane).toBe(spawned2.pane)
    expect(spawned1.worktree).toBe(b)
    expect(tmux(socket, ["show-options", "-p", "-qv", "-t", spawned1.pane, "@project_title"])).toBe("plan-cont(nvim)")
    expect(choices(socket, "opencode", b, spawned1.pane).selected?.pane).toBe(ocSecond)
    // Renaming the other OpenCode pane must not stomp the paired Neovim title; renaming its paired pane updates it.
    tmux(socket, ["set-option", "-p", "-t", ocSameSession, "@opencode_title", "pr-renamed"])
    syncWorktreeTitles(socket, b)
    expect(tmux(socket, ["show-options", "-p", "-qv", "-t", spawned1.pane, "@project_title"])).toBe("plan-cont(nvim)")
    tmux(socket, ["set-option", "-p", "-t", ocSecond, "@opencode_title", "plan-renamed"])
    syncWorktreeTitles(socket, b)
    expect(tmux(socket, ["show-options", "-p", "-qv", "-t", spawned1.pane, "@project_title"])).toBe("plan-renamed(nvim)")
    // Starting a new session (/new) in the same OpenCode pane preserves pairing via live PID.
    publish(socket, ocSecond, "opencode", { pid: panePid(ocSecond), serverPID: 123, worktree: b, directory: b, sessionID: "ses_plan_v2", rootSessionID: "ses_plan_v2" })
    expect(choices(socket, "opencode", b, spawned1.pane).selected?.pane).toBe(ocSecond)
    syncWorktreeTitles(socket, b)
    expect(tmux(socket, ["show-options", "-p", "-qv", "-t", spawned1.pane, "@project_title"])).toBe("plan-renamed(nvim)")
    // Reverse-direction binding (e.g. :ProjectBind opencode) updates Neovim's title immediately.
    resolve(socket, "opencode", b, spawned1.pane, ocSameSession)
    expect(tmux(socket, ["show-options", "-p", "-qv", "-t", spawned1.pane, "@project_title"])).toBe("pr-renamed(nvim)")
    // Switching callers re-pairs Neovim to the caller and updates its title.
    await ensureNvim(socket, b, ocSecond)
    expect(tmux(socket, ["show-options", "-p", "-qv", "-t", spawned1.pane, "@project_title"])).toBe("plan-renamed(nvim)")
    expect(choices(socket, "opencode", b, spawned1.pane).selected?.pane).toBe(ocSecond)
    setQuickfix(socket, spawned1, [{ file: fileB, line: 2, text: "first hit" }], "Spawn QF", false)
    const spawnedFile = spawnSync("nvim", ["--server", spawned1.socket!, "--remote-expr", "expand('%:p')"], { encoding: "utf8", timeout: 5000 })
    const spawnedLine = spawnSync("nvim", ["--server", spawned1.socket!, "--remote-expr", "line('.')"], { encoding: "utf8", timeout: 5000 })
    expect(spawnedFile.stdout.trim()).toBe(fileB)
    expect(spawnedLine.stdout.trim()).toBe("2")

    // 6. Hookless upstream tuicr discovery + full addComment fields + deleted @project_review does not shadow real comments + cross-worktree isolation.
    mkdirSync(path.join(config, "tuicr"), { recursive: true })
    writeFileSync(path.join(config, "tuicr/config.toml"), `no_update_check = true\nbackend = "cli"\n`)
    const xdgData = path.join(temp, "data")
    process.env.HOME = temp
    process.env.XDG_DATA_HOME = xdgData
    const reviewPane = tmux(socket, [
      "new-window", "-d", "-P", "-F", "#{pane_id}", "-t", "tools:", "-c", a,
      "sh", "-c", '"$@"; exec sleep 60', "test-review",
      "env", `HOME=${temp}`, `XDG_CONFIG_HOME=${config}`, `XDG_DATA_HOME=${xdgData}`,
      "tuicr", "--working-tree",
    ])
    const review = await wait(() => inventory(socket, "tuicr").find(target => target.pane === reviewPane && target.review?.session_file))
    expect(review.worktree).toBe(a)
    const ref = resolveReview(socket, a, editorPane, { activeOnly: true })
    expect(ref.active).toBe(true)
    expect(ref.session_file).toBe(review.review!.session_file!)
    // Manually launched tuicr (no @project_title) must not receive a stale @project_title; managed tuicr refreshes on re-pair.
    syncWorktreeTitles(socket, a)
    expect(tmux(socket, ["show-options", "-p", "-qv", "-t", reviewPane, "@project_title"])).toBe("")
    const ocA = tmux(socket, ["new-window", "-d", "-P", "-F", "#{pane_id}", "-t", "tools:", "-c", a, fakeOpencode, "60"])
    tmux(socket, ["set-option", "-p", "-t", ocA, "@project_opencode", JSON.stringify({
      pid: panePid(ocA), serverPID: 123, worktree: a, directory: a,
      sessionID: "ses_a", rootSessionID: "ses_a", stamp: "stale timestamp",
    })])
    tmux(socket, ["set-option", "-p", "-t", ocA, "@opencode_title", "rev-a"])
    tmux(socket, ["set-option", "-p", "-t", reviewPane, "@project_title", "old(tc)"])
    expect(show(socket, "tuicr", a, ocA, { shouldFocus: false }).pane).toBe(reviewPane)
    const returnBinding = tmux(socket, ["show-options", "-p", "-qv", "-t", reviewPane, "@project_binding_opencode"])
    expect(JSON.parse(returnBinding).pane).toBe(ocA)
    expect(show(socket, "opencode", a, reviewPane, { shouldFocus: false }).pane).toBe(ocA)
    expect(tmux(socket, ["show-options", "-p", "-qv", "-t", reviewPane, "@project_title"])).toBe("rev-a(tc)")
    // Worktree b must NOT pick up worktree a's active review.
    expect(() => resolveReview(socket, b, shell, { activeOnly: true })).toThrow()

    const added = addComment(ref.session_file, {
      file: path.basename(file),
      line: 2,
      side: "new",
      type: "note",
      username: "project-tools-test",
      content: "hookless feedback",
    })
    expect(added.content).toBe("hookless feedback")
    expect(added.path).toBe(path.basename(file))
    expect(added.start_line).toBe(2)
    expect(added.side).toBe("new")
    expect(added.comment_type).toBe("note")
    expect(added.author).toBe("project-tools-test")

    // 7. OpenCode plugin checks: subagent refusal + default username "OpenCode".
    const registeredTools = new Map<string, any>()
    let sessionDir = a
    let sessionParent: string | undefined
    await projectToolsPlugin.setup({
      options: { tmuxSocket: socket },
      session: {
        get: async ({ sessionID }: { sessionID: string }) => ({
          id: sessionID,
          parentID: sessionParent,
          location: { directory: sessionDir },
        }),
      },
      tool: {
        transform: async (fn: any) => fn({
          namespace: () => {},
          add: (spec: any) => registeredTools.set(spec.name, spec),
        }),
      },
    } as any)
    expect([...registeredTools.keys()].sort()).toEqual(["open", "quickfix", "review", "review_add", "review_comments"])
    sessionParent = "ses_parent"
    for (const tool of registeredTools.values()) {
      await expect(tool.execute({ file, content: "x", items: [{ file, text: "x" }] }, { sessionID: "ses_child" })).rejects.toThrow("root")
    }
    sessionParent = undefined
    const pluginOpen = await registeredTools.get("open").execute({ file: fileB, line: 2 }, { sessionID: "ses_root" })
    expect(pluginOpen.content).toContain(editorPane)
    expect(remote("expand('%:p')")).toBe(fileB)
    expect(remote("line('.')")).toBe("2")
    const pluginAdd = JSON.parse((await registeredTools.get("review_add").execute({ content: "agent note" }, { sessionID: "ses_root" })).content)
    expect(pluginAdd.comment.author).toBe("OpenCode")

    // Quit tuicr; deleted remembered @project_review falls through to persisted review with comments.
    tmux(socket, ["send-keys", "-t", reviewPane, "Escape", ":q", "Enter"])
    await wait(() => (!processStamp(review.pid) ? true : undefined))
    tmux(socket, ["set-option", "-p", "-t", editorPane, "@project_review", JSON.stringify({ worktree: a, file: path.join(temp, "deleted-empty.json"), slug: "gone", kind: "local" })])
    const afterClose = resolveReview(socket, a, editorPane)
    expect(afterClose.active).toBe(false)
    expect(comments(afterClose.session_file).some(c => c.content === "hookless feedback")).toBe(true)
    expect(comments(path.join(temp, "deleted-empty.json"))).toEqual([])

    // The moved OpenCode pane still has cwd a; reviews should launch in its linked worktree.
    for (const [name, value] of Object.entries({ HOME: temp, XDG_CONFIG_HOME: config, XDG_DATA_HOME: xdgData })) {
      tmux(socket, ["set-environment", "-t", "tools", name, value])
    }
    const reviewWorktree = path.join(temp, "review-worktree")
    git(["worktree", "add", "--quiet", "-b", "review-worktree", reviewWorktree, "HEAD"], a)
    writeFileSync(path.join(reviewWorktree, "committed.txt"), "committed\n")
    git(["add", "--", "committed.txt"], reviewWorktree)
    git(["-c", "user.name=Project tools test", "-c", "user.email=project-tools@example.invalid", "commit", "-qm", "moved worktree commit"], reviewWorktree)
    publish(socket, ocSameSession, "opencode", {
      pid: panePid(ocSameSession), serverPID: 123, worktree: reviewWorktree, directory: reviewWorktree,
      sessionID: "ses_same", rootSessionID: "ses_same",
    })
    const reviewDirectory = directoryForPane(socket, ocSameSession)
    expect(reviewDirectory).toBe(reviewWorktree)
    const clean = show(socket, "tuicr", reviewDirectory, ocSameSession, { shouldFocus: false })
    const startCommand = (pane: string) => tmux(socket, ["display-message", "-p", "-t", pane, "#{pane_start_command}"])
    const capture = (pane: string) => tmux(socket, ["capture-pane", "-p", "-t", pane])
    expect(startCommand(clean.pane)).not.toContain("--working-tree")
    await wait(() => capture(clean.pane).includes("moved worktree commit") || undefined)
    tmux(socket, ["send-keys", "-t", clean.pane, "Enter"])
    await wait(() => capture(clean.pane).includes("committed.txt") || undefined)
    tmux(socket, ["kill-pane", "-t", clean.pane])

    writeFileSync(path.join(reviewWorktree, "draft.txt"), "uncommitted\n")
    const dirty = show(socket, "tuicr", reviewDirectory, ocSameSession, { shouldFocus: false })
    expect(startCommand(dirty.pane)).toContain("--working-tree")
    await wait(() => capture(dirty.pane).includes("draft.txt") || undefined)
  } finally {
    process.env.HOME = origHome
    if (origXdgData === undefined) delete process.env.XDG_DATA_HOME
    else process.env.XDG_DATA_HOME = origXdgData
    try { tmux(socket, ["kill-server"]) } catch {}
    rmSync(temp, { recursive: true, force: true })
    rmSync(snapshotDir, { recursive: true, force: true })
  }
}, 30000)

test("opencode_inline.lua: fence strip, search parsing, @file filtering past 30, dd/edit guards, and out-of-tmux show guard", () => {
  const script = `
    local oi = require("opencode_inline")
    oi.setup()

    -- Fence stripping & search parsing
    assert(oi._strip_outer_fence("\`\`\`lua\\nprint(1)\\n\`\`\`") == "print(1)")
    assert(oi._strip_outer_fence("\`\`\`lua\\n\`\`\`") == "")
    assert(oi._strip_outer_fence("plain()") == "plain()")
    local items = oi._parse_search_items("a/b.lua:12:4: found here\\n\`c.py\`:5: fallback", "/tmp")
    assert(#items == 2 and items[1].filename == "/tmp/a/b.lua" and items[1].lnum == 12 and items[1].col == 4)
    assert(items[2].filename == "/tmp/c.py" and items[2].lnum == 5 and items[2].col == 1)

    -- @file filtering past 30 entries
    local many = {}
    for i = 1, 50 do table.insert(many, string.format("dir/file_%02d.lua", i)) end
    assert(#oi._filter_files(many, "") == 30)
    local found45 = oi._filter_files(many, "45")
    assert(#found45 == 1 and found45[1].word == "dir/file_45.lua")

    -- Deleted-range (dd) and intervening-edit guards refuse to overwrite user edits
    local callbacks = {}
    vim.system = function(cmd, opts, cb)
      if cmd[1] == "opencode" then
        table.insert(callbacks, function(out)
          opts.stdout(nil, vim.json.encode({ type = "text", part = { messageID = "m1", text = out } }) .. "\\n")
          cb({ code = 0 })
        end)
        return { kill = function() end }
      end
      return { kill = function() end }
    end

    -- Case A: dd deletes the anchored line -> surviving lines stay intact
    vim.cmd("enew!")
    vim.api.nvim_buf_set_lines(0, 0, -1, false, { "keep-1", "target", "keep-2" })
    vim.api.nvim_win_set_cursor(0, { 2, 0 })
    oi.inline({ prompt = "change" })
    vim.cmd("2delete _")
    callbacks[1]("REPLACED")
    vim.wait(100, function() return false end, 10)
    assert(vim.deep_equal(vim.api.nvim_buf_get_lines(0, 0, -1, false), { "keep-1", "keep-2" }), "dd must not overwrite surviving line")

    -- Case B: user edits target line while request is in flight -> buffer unchanged
    vim.cmd("enew!")
    vim.api.nvim_buf_set_lines(0, 0, -1, false, { "a", "original", "c" })
    vim.api.nvim_win_set_cursor(0, { 2, 0 })
    oi.inline({ prompt = "change" })
    vim.api.nvim_buf_set_lines(0, 1, 2, false, { "user-edited" })
    callbacks[2]("STALE_AI")
    vim.wait(100, function() return false end, 10)
    assert(vim.api.nvim_buf_get_lines(0, 1, 2, false)[1] == "user-edited", "intervening user edit must not be clobbered")

    -- project_tools.show outside tmux notifies cleanly instead of hitting default tmux server
    local pt = require("project_tools")
    local notified
    vim.notify = function(msg) notified = msg end
    pt.show("opencode")
    assert(notified and notified:find("requires tmux"), "expected tmux guard notice, got: " .. tostring(notified))
    print("LUA_UNIT_TESTS_OK")
  `
  const env = { ...process.env }
  delete env.TMUX
  delete env.TMUX_PANE
  const res = spawnSync("nvim", ["--headless", "-u", "NONE", "--cmd", "set rtp^=~/.vim", "-c", `lua ${script}`, "-c", "qa!"], {
    encoding: "utf8",
    env,
    timeout: 10000,
  })
  expect(res.status, res.stderr + res.stdout).toBe(0)
  expect(res.stdout + res.stderr).toContain("LUA_UNIT_TESTS_OK")
})
