import { spawnSync } from "node:child_process"
import { existsSync, readFileSync, realpathSync, statSync } from "node:fs"
import { homedir, tmpdir } from "node:os"
import path from "node:path"

export type Kind = "nvim" | "opencode" | "tuicr"
export type ReviewRef = {
  session_file: string
  slug: string | null
  kind: string
  active: boolean
}
export type RecordData = {
  pid: number
  stamp?: string
  worktree: string | null
  socket?: string
  sessionID?: string | null
  rootSessionID?: string | null
  serverPID?: number
  directory?: string
  parentID?: string
  review?: { session_file?: string | null; slug?: string | null; kind?: string } | null
}
export type Target = RecordData & {
  pane: string
  window: string
  tmux_session: string
  activity?: number
  kind: Kind
}
export type QuickfixItem = {
  file: string
  line?: number
  col?: number
  text: string
  type?: string
}
export type ReviewCommentInput = {
  content: string
  file?: string
  line?: number
  end_line?: number
  side?: "old" | "new"
  type?: string
  username?: string
}

type PaneBinding = {
  pane?: string
  identity?: string | null
  pid?: number
  worktree?: string | null
  pending?: boolean
}

type PaneRow = {
  pane: string
  window: string
  tmux_session: string
  pane_pid: number
  command: string
  path: string
  activity: number
  nvim: RecordData | null
  opencode: RecordData | null
  opencode_title: string
  project_title: string
  bind_opencode: PaneBinding | null
}

const SEP = "\x1f"
const inflightNvim = new Map<string, Promise<Target>>()

function run(command: string, args: string[], options: { cwd?: string; env?: NodeJS.ProcessEnv; input?: string } = {}) {
  const result = spawnSync(command, args, { ...options, encoding: "utf8", timeout: 5000, maxBuffer: 2 * 1024 * 1024 })
  if (result.error || result.status !== 0) throw new Error(result.error?.message || result.stderr?.trim() || `${command} failed`)
  return result.stdout.trimEnd()
}

export function tmuxSocket(env: NodeJS.ProcessEnv = process.env) {
  return env.PROJECT_TOOLS_TMUX_SOCKET || env.TMUX?.split(",")[0]
}

export function tmux(socket: string | undefined, args: string[]) {
  return run("tmux", [...(socket ? ["-S", socket] : ["-L", "default"]), ...args])
}

function runGit(directory: string, args: string[]) {
  const env = { ...process.env }
  delete env.GIT_DIR
  delete env.GIT_WORK_TREE
  return run("git", args, { cwd: directory, env })
}

export function worktree(directory: string) {
  const real = realpathSync(directory)
  if (!statSync(real).isDirectory()) throw new Error(`Not a directory: ${directory}`)
  try { return realpathSync(runGit(real, ["rev-parse", "--show-toplevel"])) }
  catch { return real }
}

export function safeWorktree(directory: string | null | undefined) {
  if (!directory) return null
  try { return worktree(directory) }
  catch { return null }
}

export function processStamp(pid: number) {
  if (!Number.isSafeInteger(pid) || pid <= 0) return ""
  try { return run("ps", ["-p", String(pid), "-o", "lstart="]).trim() }
  catch { return "" }
}

function alive(data: { pid: number; stamp?: string }) {
  const stamp = processStamp(data.pid)
  return !!stamp && (!data.stamp || data.stamp === stamp)
}

function parseJson<T>(text: string | undefined): T | null {
  if (!text) return null
  try { return JSON.parse(text) as T }
  catch { return null }
}

function option(socket: string | undefined, pane: string, name: string): any {
  try { return parseJson(tmux(socket, ["show-options", "-p", "-qv", "-t", pane, name])) }
  catch { return null }
}

function setPaneTitle(socket: string | undefined, pane: string, title: string | null) {
  tmux(socket, [
    ...(title
      ? ["set-option", "-p", "-t", pane, "@project_title", title]
      : ["set-option", "-p", "-u", "-t", pane, "@project_title"]),
    ";",
    "if-shell", "-t", pane, "-F", "#{automatic-rename}",
    `set-window-option -t ${pane} automatic-rename on`,
  ])
  try { tmux(socket, ["refresh-client", "-S"]) } catch {}
}

function hasProjectTitle(socket: string | undefined, pane: string) {
  try { return !!tmux(socket, ["show-options", "-p", "-qv", "-t", pane, "@project_title"]).trim() }
  catch { return false }
}

function listPanes(socket: string | undefined): PaneRow[] {
  const fmt = [
    "#{pane_id}", "#{window_id}", "#{session_id}", "#{pane_pid}",
    "#{pane_current_command}", "#{pane_current_path}", "#{window_activity}",
    "#{@project_nvim}", "#{@project_opencode}", "#{@opencode_title}", "#{@project_title}", "#{@project_binding_opencode}",
  ].join(SEP)
  const output = tmux(socket, ["list-panes", "-a", "-F", fmt])
  return output.split("\n").filter(Boolean).map(line => {
    const [pane, window, tmux_session, pid, command, cwd, activity, nvimRaw, ocRaw, ocTitle, projTitle, bindOcRaw] = line.split(SEP)
    return {
      pane,
      window,
      tmux_session,
      pane_pid: Number(pid) || 0,
      command: command || "",
      path: cwd || "",
      activity: Number(activity) || 0,
      nvim: parseJson<RecordData>(nvimRaw),
      opencode: parseJson<RecordData>(ocRaw),
      opencode_title: (ocTitle || "").trim(),
      project_title: (projTitle || "").trim(),
      bind_opencode: parseJson<PaneBinding>(bindOcRaw),
    }
  })
}

export function identity(data: RecordData) {
  return data.socket || data.rootSessionID || data.sessionID || String(data.pid)
}

function selectTarget<T extends RecordData & { pane: string; tmux_session: string; activity?: number }>(
  candidates: T[],
  binding: PaneBinding | null | undefined,
  originSession: string | undefined,
  selfPane?: string,
): T | undefined {
  if (!candidates.length) return undefined
  if (selfPane) {
    const self = candidates.find(c => c.pane === selfPane)
    if (self) return self
  }
  const remembered = candidates.find(c =>
    binding?.pane === c.pane &&
    binding?.worktree === c.worktree &&
    (binding?.identity === identity(c) || (!!binding?.pid && binding.pid === c.pid) || !!binding?.pending),
  )
  if (remembered) return remembered
  if (candidates.length === 1) return candidates[0]
  const pool = originSession ? candidates.filter(c => c.tmux_session === originSession) : []
  return (pool.length ? pool : candidates).slice().sort((a, b) => (b.activity ?? 0) - (a.activity ?? 0))[0]
}

type LiveOpencode = RecordData & { pane: string; tmux_session: string; activity: number; opencode_title: string }

function liveOpencodeIn(panes: PaneRow[], root: string): LiveOpencode[] {
  const procs = processTable()
  return panes.flatMap(row =>
    row.opencode && row.opencode.worktree === root && opencodeInPane(row.opencode.pid, row.pane_pid, procs)
      ? [{ ...row.opencode, pane: row.pane, tmux_session: row.tmux_session, activity: row.activity, opencode_title: row.opencode_title }]
      : [],
  )
}

export function worktreeLabel(
  socket: string | undefined,
  root: string,
  pane?: string,
  panes?: PaneRow[],
  liveOc?: LiveOpencode[],
) {
  try {
    const rows = panes ?? listPanes(socket)
    const origin = pane ? rows.find(row => row.pane === pane) : undefined
    const oc = selectTarget(liveOc ?? liveOpencodeIn(rows, root), origin?.bind_opencode, origin?.tmux_session, origin?.pane)
    if (oc?.opencode_title) return oc.opencode_title
  } catch {}
  return path.basename(root).slice(0, 15)
}

export function publish(socket: string | undefined, pane: string, kind: "nvim" | "opencode", data: RecordData) {
  if (!/^%\d+$/.test(pane)) throw new Error("Missing explicit tmux pane")
  const value = kind === "nvim" ? { ...data, stamp: processStamp(data.pid) } : data
  tmux(socket, ["set-option", "-p", "-t", pane, `@project_${kind}`, JSON.stringify(value)])
  const resumable = data.rootSessionID || data.sessionID
  if (kind === "opencode" && resumable) {
    tmux(socket, ["set-option", "-p", "-t", pane, "@project_last_opencode", JSON.stringify({ ...value, sessionID: resumable })])
  }
  if (kind === "nvim" && data.worktree) {
    try { setPaneTitle(socket, pane, `${worktreeLabel(socket, data.worktree, pane)}(nvim)`) } catch {}
  }
}

export function unpublish(socket: string | undefined, pane: string, kind: "nvim" | "opencode", pid: number) {
  const value = option(socket, pane, `@project_${kind}`)
  if (value?.pid === pid) {
    tmux(socket, ["set-option", "-p", "-u", "-t", pane, `@project_${kind}`])
    if (kind === "nvim") {
      try { setPaneTitle(socket, pane, null) } catch {}
    }
  }
}

export function syncWorktreeTitles(socket: string | undefined, root: string) {
  const panes = listPanes(socket)
  const liveOc = liveOpencodeIn(panes, root)
  const byPane = new Map(panes.map(row => [row.pane, row]))
  for (const row of panes) {
    if (row.nvim && alive(row.nvim) && row.nvim.socket && existsSync(row.nvim.socket) && row.nvim.worktree === root) {
      try { setPaneTitle(socket, row.pane, `${worktreeLabel(socket, root, row.pane, panes, liveOc)}(nvim)`) } catch {}
    }
  }
  if (panes.some(row => row.command === "tuicr") || activeTuicrEntries().length > 0) {
    for (const target of matches(tuicrInventory(panes), root)) {
      if (byPane.get(target.pane)?.project_title) {
        try { setPaneTitle(socket, target.pane, `${worktreeLabel(socket, root, target.pane, panes, liveOc)}(tc)`) } catch {}
      }
    }
  }
}

export function tuicrReviewsDir(env: NodeJS.ProcessEnv = process.env) {
  const home = env.HOME || homedir()
  if (process.platform === "darwin") return path.join(home, "Library", "Application Support", "tuicr", "reviews")
  return path.join(env.XDG_DATA_HOME || path.join(home, ".local", "share"), "tuicr", "reviews")
}

type ActiveTuicrEntry = { pid: number; slug?: string; path?: string; last_seen_at?: string }

export function activeTuicrEntries(env: NodeJS.ProcessEnv = process.env): ActiveTuicrEntry[] {
  const file = path.join(tuicrReviewsDir(env), "active_sessions.json")
  if (!existsSync(file)) return []
  try {
    const parsed = JSON.parse(readFileSync(file, "utf8")) as { sessions?: ActiveTuicrEntry[] }
    return (parsed.sessions || []).filter(entry =>
      Number.isSafeInteger(entry.pid) && entry.pid > 0 && typeof entry.path === "string" && existsSync(entry.path) && alive({ pid: entry.pid }),
    )
  } catch { return [] }
}

function processTable() {
  const table = new Map<number, { ppid: number; comm: string }>()
  try {
    for (const line of run("ps", ["-eo", "pid=,ppid=,comm="]).split("\n")) {
      const match = line.trim().match(/^(\d+)\s+(\d+)\s+(.+)$/)
      if (match) table.set(Number(match[1]), { ppid: Number(match[2]), comm: match[3].trim() })
    }
  } catch {}
  return table
}

function ownerPane<T>(pid: number, byPanePid: Map<number, T>, procs: ReturnType<typeof processTable>) {
  let current = pid
  for (let depth = 0; depth < 32 && current > 1; depth++) {
    const pane = byPanePid.get(current)
    if (pane !== undefined) return pane
    const next = procs.get(current)?.ppid
    if (!next || next === current) break
    current = next
  }
  return undefined
}

function opencodeInPane(pid: number, panePid: number, procs = processTable()) {
  const comm = procs.get(pid)?.comm
  return !!comm && path.basename(comm) === "opencode"
    && ownerPane(pid, new Map([[panePid, panePid]]), procs) === panePid
}

function readSessionMeta(file: string): { repo_path?: string; is_pr: boolean } {
  try {
    const data = JSON.parse(readFileSync(file, "utf8")) as { repo_path?: string; pr_session_key?: unknown }
    return { repo_path: typeof data.repo_path === "string" ? data.repo_path : undefined, is_pr: !!data.pr_session_key }
  } catch { return { is_pr: false } }
}

function tuicrInventory(panes: PaneRow[]): Target[] {
  const activeEntries = activeTuicrEntries()
  if (!activeEntries.length && !panes.some(row => row.command === "tuicr")) return []
  const byPanePid = new Map(panes.map(pane => [pane.pane_pid, pane]))
  const procs = processTable()
  const targets: Target[] = []
  const seenPids = new Set<number>()

  for (const entry of activeEntries) {
    const pane = ownerPane(entry.pid, byPanePid, procs)
    if (!pane) continue
    seenPids.add(entry.pid)
    const meta = entry.path ? readSessionMeta(entry.path) : { is_pr: false }
    const wt = safeWorktree(meta.repo_path) || safeWorktree(pane.path)
    targets.push({
      pid: entry.pid,
      worktree: wt,
      pane: pane.pane,
      window: pane.window,
      tmux_session: pane.tmux_session,
      activity: pane.activity,
      kind: "tuicr",
      review: entry.path ? { session_file: entry.path, slug: entry.slug ?? null, kind: meta.is_pr ? "pr" : "local" } : null,
    })
  }

  for (const [pid, info] of procs) {
    if (seenPids.has(pid) || path.basename(info.comm) !== "tuicr") continue
    const pane = ownerPane(pid, byPanePid, procs)
    if (!pane) continue
    targets.push({
      pid,
      worktree: safeWorktree(pane.path),
      pane: pane.pane,
      window: pane.window,
      tmux_session: pane.tmux_session,
      activity: pane.activity,
      kind: "tuicr",
      review: null,
    })
  }
  return targets
}

export function inventory(socket: string | undefined, kind: Kind): Target[] {
  const panes = listPanes(socket)
  if (kind === "tuicr") return tuicrInventory(panes)
  const procs = kind === "opencode" ? processTable() : undefined
  return panes.flatMap(pane => {
    const data = kind === "nvim" ? pane.nvim : pane.opencode
    if (!data) return []
    if (kind === "opencode" && !opencodeInPane(data.pid, pane.pane_pid, procs)) return []
    if (kind === "nvim" && (!alive(data) || !data.socket || !existsSync(data.socket))) return []
    return [{ ...data, pane: pane.pane, window: pane.window, tmux_session: pane.tmux_session, activity: pane.activity, kind }]
  })
}

export function directoryForPane(socket: string | undefined, pane: string) {
  const fmt = ["#{@project_nvim}", "#{@project_opencode}", "#{pane_pid}", "#{pane_current_command}", "#{pane_current_path}"].join(SEP)
  const [nvimRaw, ocRaw, panePid, command, cwd] = tmux(socket, ["display-message", "-p", "-t", pane, fmt]).split(SEP)
  const nvim = parseJson<RecordData>(nvimRaw)
  if (nvim?.worktree && alive(nvim)) return nvim.directory || nvim.worktree
  const opencode = parseJson<RecordData>(ocRaw)
  if (opencode?.worktree && opencodeInPane(opencode.pid, Number(panePid))) return opencode.directory || opencode.worktree
  if (command === "tuicr") {
    const reviews = inventory(socket, "tuicr").filter(target => target.pane === pane && target.worktree)
    if (reviews.length === 1 && reviews[0].worktree) return reviews[0].worktree
  }
  return cwd
}

export function matches(targets: Target[], directory: string) {
  const root = worktree(directory)
  return targets.filter(target => target.worktree === root)
}

function paneSession(socket: string | undefined, pane: string | undefined) {
  if (!pane) return undefined
  try { return tmux(socket, ["display-message", "-p", "-t", pane, "#{session_id}"]) || undefined }
  catch { return undefined }
}

export function choices(socket: string | undefined, kind: Kind, directory: string, from?: string) {
  const candidates = matches(inventory(socket, kind), directory)
  const binding = from ? (option(socket, from, `@project_binding_${kind}`) as PaneBinding | null) : null
  const selected = selectTarget(candidates, binding, candidates.length > 1 ? paneSession(socket, from) : undefined)
  return { candidates, selected }
}

function pairOpencode(
  socket: string | undefined,
  from: string | undefined,
  targetPane: string,
  root: string,
  kind?: "nvim" | "tuicr",
) {
  if (!from || from === targetPane) return false
  let raw = ""
  const fmt = ["#{@project_opencode}", "#{@opencode_title}", "#{pane_pid}"].join(SEP)
  try { raw = tmux(socket, ["display-message", "-p", "-t", from, fmt]) }
  catch { return false }
  const [ocRaw, title, panePid] = raw.split(SEP)
  const data = parseJson<RecordData>(ocRaw)
  if (!data || data.worktree !== root || !opencodeInPane(data.pid, Number(panePid))) return false
  try {
    tmux(socket, ["set-option", "-p", "-t", targetPane, "@project_binding_opencode",
      JSON.stringify({ pane: from, identity: identity(data), pid: data.pid, worktree: root })])
    if (kind === "nvim" || (kind === "tuicr" && hasProjectTitle(socket, targetPane))) {
      const label = (title || "").trim() || path.basename(root).slice(0, 15)
      setPaneTitle(socket, targetPane, `${label}(${kind === "nvim" ? "nvim" : "tc"})`)
      return true
    }
  } catch {}
  return false
}

export function remember(socket: string | undefined, from: string | undefined, target: Target) {
  if (!from) return false
  let updatedTitle = false
  try {
    tmux(socket, ["set-option", "-p", "-t", from, `@project_binding_${target.kind}`,
      JSON.stringify({ pane: target.pane, identity: identity(target), pid: target.pid, worktree: target.worktree })])
    if (target.kind === "tuicr" && target.review?.session_file) {
      tmux(socket, ["set-option", "-p", "-t", from, "@project_review",
        JSON.stringify({ worktree: target.worktree, file: target.review.session_file, slug: target.review.slug, kind: target.review.kind || "local" })])
    }
    if ((target.kind === "nvim" || target.kind === "tuicr") && target.worktree) {
      updatedTitle = pairOpencode(socket, from, target.pane, target.worktree, target.kind)
    } else if (target.kind === "opencode" && target.worktree) {
      const raw = tmux(socket, ["display-message", "-p", "-t", from, `#{@project_nvim}${SEP}#{@project_title}`])
      const [nvimRaw, projTitle] = raw.split(SEP)
      const nvim = parseJson<RecordData>(nvimRaw)
      if (nvim && alive(nvim) && nvim.worktree === target.worktree) {
        setPaneTitle(socket, from, `${worktreeLabel(socket, target.worktree, from)}(nvim)`)
      } else if (projTitle?.trim().endsWith("(tc)")) {
        setPaneTitle(socket, from, `${worktreeLabel(socket, target.worktree, from)}(tc)`)
      }
    }
  } catch {}
  return updatedTitle
}

export function resolve(socket: string | undefined, kind: Kind, directory: string, from?: string, selectedPane?: string) {
  const result = choices(socket, kind, directory, from)
  const target = selectedPane ? result.candidates.find(candidate => candidate.pane === selectedPane) : result.selected
  if (!target) throw new Error(`No registered ${kind} for ${directory}`)
  remember(socket, from, target)
  return target
}

function activeClient(socket: string | undefined) {
  let output = ""
  try { output = tmux(socket, ["list-clients", "-F", "#{client_name}\t#{client_activity}"]) }
  catch { return undefined }
  const clients = output.split("\n").filter(Boolean).map(line => {
    const [name, activity] = line.split("\t")
    return { name, activity: Number(activity) || 0 }
  })
  if (!clients.length) return undefined
  clients.sort((a, b) => b.activity - a.activity)
  return clients[0].name
}

export function focus(socket: string | undefined, target: Pick<Target, "pane" | "window" | "tmux_session">, client?: string) {
  const selected = client || activeClient(socket)
  if (selected) {
    try { tmux(socket, ["switch-client", "-c", selected, "-t", target.tmux_session]) } catch {}
  }
  tmux(socket, ["select-window", "-t", target.window])
  tmux(socket, ["select-pane", "-t", target.pane])
}

export type ShowOptions = {
  pick?: string
  client?: string
  session?: string
  shouldFocus?: boolean
}

export function show(socket: string | undefined, kind: Kind, directory: string, from?: string, opts: ShowOptions = {}) {
  const root = worktree(directory)
  const shouldFocus = opts.shouldFocus !== false
  const found = choices(socket, kind, root, from)
  if (found.candidates.length) {
    const explicitSession = kind === "opencode" && opts.session
      ? found.candidates.find(c => c.sessionID === opts.session || c.rootSessionID === opts.session)
      : undefined
    const target = opts.pick
      ? found.candidates.find(c => c.pane === opts.pick)
      : (opts.session ? explicitSession : found.selected)
    if (target) {
      const updatedTitle = remember(socket, from, target)
      if (!updatedTitle && (kind === "nvim" || (kind === "tuicr" && hasProjectTitle(socket, target.pane)))) {
        try { setPaneTitle(socket, target.pane, `${worktreeLabel(socket, root, target.pane)}(${kind === "nvim" ? "nvim" : "tc"})`) } catch {}
      }
      if (shouldFocus) focus(socket, target, opts.client)
      return target
    }
  }

  const originSession = paneSession(socket, from) || (() => {
    const client = opts.client || activeClient(socket)
    if (!client) return undefined
    try { return tmux(socket, ["display-message", "-p", "-c", client, "#{session_id}"]) || undefined }
    catch { return undefined }
  })()

  let args: string[]
  let pendingIdentity: string | null = null
  if (kind === "tuicr") {
    args = ["tuicr", "--working-tree"]
    try {
      const status = runGit(root, ["--no-optional-locks", "status", "--porcelain=v1", "--untracked-files=normal"])
      if (!status) args = ["tuicr"]
    } catch {}
  } else if (kind === "nvim") {
    args = ["nvim"]
  } else {
    args = ["opencode", directory]
    let resumeSession = opts.session
    if (!resumeSession && from) {
      const binding = option(socket, from, "@project_binding_opencode")
      const previous = binding ? option(socket, binding.pane, "@project_last_opencode") : null
      if (previous?.worktree === root && previous.sessionID === binding.identity) resumeSession = previous.sessionID
    }
    if (resumeSession) {
      args.push("--session", resumeSession)
      pendingIdentity = resumeSession
    }
  }

  const pane = tmux(socket, [
    "new-window", "-d", "-P", "-F", "#{pane_id}",
    ...(originSession ? ["-t", `${originSession}:`] : []),
    "-c", root,
    "sh", "-c", '"$@"; tmux set-option -p -u -t "$TMUX_PANE" @project_title 2>/dev/null || true; exec "${SHELL:-/bin/sh}"', "project-tools", ...args,
  ])
  if (kind === "nvim" || kind === "tuicr") {
    pairOpencode(socket, from, pane, root)
    try { setPaneTitle(socket, pane, `${worktreeLabel(socket, root, pane)}(${kind === "nvim" ? "nvim" : "tc"})`) } catch {}
  }
  const window = tmux(socket, ["display-message", "-p", "-t", pane, "#{window_id}"])
  const tmux_session = tmux(socket, ["display-message", "-p", "-t", pane, "#{session_id}"])
  const target: Target = { kind, pane, window, tmux_session, worktree: root, pid: 0, sessionID: pendingIdentity, rootSessionID: pendingIdentity }
  if (from) {
    try {
      tmux(socket, ["set-option", "-p", "-t", from, `@project_binding_${kind}`,
        JSON.stringify({ pane, identity: pendingIdentity, worktree: root, pending: true })])
    } catch {}
  }
  if (shouldFocus) focus(socket, target, opts.client)
  return target
}

export async function ensureNvim(socket: string | undefined, directory: string, from?: string, client?: string): Promise<Target> {
  const root = worktree(directory)
  const found = choices(socket, "nvim", root, from)
  if (found.selected) {
    remember(socket, from, found.selected)
    return found.selected
  }
  const key = `${socket ?? ""}\0${root}`
  const existing = inflightNvim.get(key)
  if (existing) {
    const target = await existing
    remember(socket, from, target)
    return target
  }

  const task = (async () => {
    const spawned = show(socket, "nvim", root, from, { client, shouldFocus: false })
    // ponytail: fixed 5s poll on the spawned pane only; fast (~300ms) in normal use.
    for (let attempt = 0; attempt < 50; attempt++) {
      const data = option(socket, spawned.pane, "@project_nvim") as RecordData | null
      if (data && alive(data) && data.socket && existsSync(data.socket)) {
        const ready: Target = { ...data, pane: spawned.pane, window: spawned.window, tmux_session: spawned.tmux_session, kind: "nvim" }
        remember(socket, from, ready)
        return ready
      }
      await Bun.sleep(100)
    }
    throw new Error(`Timed out waiting for Neovim in ${spawned.pane} to register`)
  })()

  inflightNvim.set(key, task)
  try { return await task }
  finally { inflightNvim.delete(key) }
}

export function isTuicrSnapshot(filename: string) {
  try {
    const file = realpathSync(filename)
    return file.startsWith(path.join(realpathSync(tmpdir()), "tuicr", "snapshots") + path.sep)
  } catch { return false }
}

export function openFile(
  socket: string | undefined,
  target: Target,
  filename: string,
  line?: number,
  client?: string,
  shouldFocus = true,
) {
  const file = realpathSync(filename)
  if (!statSync(file).isFile()) throw new Error("Only regular files can be opened")
  if (!target.socket || !target.worktree) throw new Error("Missing registered editor socket/worktree")
  if (line !== undefined && (!Number.isSafeInteger(line) || line < 1)) throw new Error("Line must be a positive integer")
  const data = JSON.stringify({ file, line: line ?? 1, worktree: target.worktree, pid: target.pid, snapshot: isTuicrSnapshot(file) }).replace(/'/g, "''")
  const result = run("nvim", ["--server", target.socket, "--remote-expr", `luaeval("require('project_tools').open(_A)", json_decode('${data}'))`])
  if (result !== "1" && result !== "true") throw new Error("Editor did not confirm the file handoff")
  if (shouldFocus) focus(socket, target, client)
}

export function setQuickfix(
  socket: string | undefined,
  target: Target,
  items: QuickfixItem[],
  title = "OpenCode",
  open = true,
  client?: string,
  shouldFocus = true,
) {
  if (!target.socket || !target.worktree) throw new Error("Missing registered editor socket/worktree")
  const validated: Array<{ filename: string; lnum: number; col: number; text: string; type: string }> = []
  const skipped: string[] = []
  for (const item of items) {
    try {
      const resolved = realpathSync(path.resolve(target.worktree, item.file))
      if (!statSync(resolved).isFile() || isTuicrSnapshot(resolved)) {
        skipped.push(item.file)
        continue
      }
      const line = item.line ?? 1
      const col = item.col ?? 1
      if (!Number.isSafeInteger(line) || line < 1 || !Number.isSafeInteger(col) || col < 1) {
        skipped.push(item.file)
        continue
      }
      const type = item.type && /^[EWIN]$/i.test(item.type) ? item.type.toUpperCase() : ""
      validated.push({ filename: resolved, lnum: line, col, text: String(item.text || ""), type })
    } catch {
      skipped.push(item.file)
    }
  }
  if (!validated.length) throw new Error(`No valid files in quickfix items${skipped.length ? ` (skipped: ${skipped.join(", ")})` : ""}`)
  const payload = JSON.stringify({
    worktree: target.worktree,
    pid: target.pid,
    title: String(title || "OpenCode"),
    open,
    items: validated,
  }).replace(/'/g, "''")
  const result = run("nvim", ["--server", target.socket, "--remote-expr", `luaeval("require('project_tools').quickfix(_A)", json_decode('${payload}'))`])
  if (result !== "1" && result !== "true") throw new Error("Editor did not confirm quickfix update")
  if (shouldFocus) focus(socket, target, client)
  return { loaded: validated.length, skipped }
}

type TuicrListRow = {
  slug: string
  kind: string
  path: string
  updated_at?: string
  comment_count?: number
  active?: boolean
}

export function tuicrList(directory: string): TuicrListRow[] {
  const root = worktree(directory)
  try {
    return JSON.parse(run("tuicr", ["review", "list", "--repo", root])) as TuicrListRow[]
  } catch { return [] }
}

export function resolveReview(
  socket: string | undefined,
  directory: string,
  from?: string,
  opts: { activeOnly?: boolean; selectedPane?: string } = {},
): ReviewRef {
  const root = worktree(directory)
  let otherPaneFiles = new Set<string>()
  try {
    const allLive = inventory(socket, "tuicr")
    otherPaneFiles = new Set(
      allLive.filter(t => t.worktree !== root && t.review?.session_file).map(t => realpathSync(t.review!.session_file!)),
    )
    const live = choices(socket, "tuicr", root, from)
    const picked = opts.selectedPane
      ? live.candidates.find(c => c.pane === opts.selectedPane)
      : live.selected
    if (picked?.review?.session_file) {
      remember(socket, from, picked)
      return {
        session_file: picked.review.session_file,
        slug: picked.review.slug ?? null,
        kind: picked.review.kind || "local",
        active: true,
      }
    }
  } catch {}

  const matchesWorktree = (row: TuicrListRow) => {
    if (!row.path || !existsSync(row.path)) return false
    const real = realpathSync(row.path)
    if (otherPaneFiles.has(real)) return false
    const meta = readSessionMeta(real)
    if (meta.repo_path) return safeWorktree(meta.repo_path) === root
    return false
  }

  const rows = tuicrList(root).filter(matchesWorktree)
  const active = rows.filter(row => row.active)
  if (active.length) {
    active.sort((a, b) => (b.updated_at || "").localeCompare(a.updated_at || ""))
    const chosen = active[0]
    if (from) {
      try {
        tmux(socket, ["set-option", "-p", "-t", from, "@project_review",
          JSON.stringify({ worktree: root, file: chosen.path, slug: chosen.slug, kind: chosen.kind })])
      } catch {}
    }
    return { session_file: chosen.path, slug: chosen.slug, kind: chosen.kind, active: true }
  }

  if (opts.activeOnly) throw new Error(`No active tuicr review for ${root}; open tuicr first`)

  const saved = from ? option(socket, from, "@project_review") : null
  if (saved?.worktree === root && typeof saved.file === "string" && existsSync(saved.file)) {
    return { session_file: saved.file, slug: saved.slug ?? null, kind: saved.kind || "local", active: false }
  }

  const withComments = rows.filter(row => (row.comment_count ?? 0) > 0)
  withComments.sort((a, b) => (b.updated_at || "").localeCompare(a.updated_at || ""))
  if (withComments.length) {
    const latest = withComments[0]
    return { session_file: latest.path, slug: latest.slug, kind: latest.kind, active: false }
  }
  throw new Error(`No review session found for ${root}; open tuicr first`)
}

export function comments(file: string) {
  if (!existsSync(file)) return []
  return JSON.parse(run("tuicr", ["review", "comments", "--session", file])) as Array<{
    id?: string
    location?: string
    comment_type: string
    path?: string
    start_line?: number
    end_line?: number
    side?: string
    author?: string
    lifecycle_state?: string
    content: string
  }>
}

export function addComment(file: string, input: ReviewCommentInput) {
  if (!input.content?.trim()) throw new Error("Comment content must not be empty")
  const payload: Record<string, unknown> = { content: input.content }
  if (input.type) payload.type = input.type
  if (input.file) payload.file = input.file
  if (input.line !== undefined) {
    if (input.end_line !== undefined) {
      payload.start_line = input.line
      payload.end_line = input.end_line
    } else {
      payload.line = input.line
    }
  }
  if (input.side) payload.side = input.side
  if (input.username) payload.username = input.username
  return JSON.parse(run("tuicr", ["review", "add", "--session", file, "--input", "-"], { input: JSON.stringify(payload) }))
}

export function commentPrompt(file: string) {
  const entries = comments(file)
  if (!entries.length) throw new Error("No saved review comments")
  return ["I reviewed your code with tuicr. Please address these comments.", "", ...entries.map((entry, i) =>
    `${i + 1}. [${entry.comment_type.toUpperCase()}] ${entry.path ? `${entry.path}${entry.start_line ? `:${entry.start_line}` : ""}: ` : ""}${entry.content}`)].join("\n")
}

async function main() {
  const args = process.argv.slice(2)
  const command = args.shift()
  const flag = (name: string) => {
    const index = args.indexOf(name)
    if (index < 0) return undefined
    const value = args[index + 1]
    args.splice(index, 2)
    if (!value) throw new Error(`Missing ${name}`)
    return value
  }
  const socket = tmuxSocket()
  const from = flag("--from") || process.env.TMUX_PANE
  const client = flag("--client")
  const pick = flag("--pick")
  const session = flag("--session")
  const lineArg = flag("--line")
  const line = lineArg ? Number(lineArg) : undefined

  const directory = (index = 1) => args[index] || (from ? directoryForPane(socket, from) : process.cwd())
  let result: unknown

  if (command === "register") {
    if (!from) throw new Error("Not in a tmux pane")
    if (args[0] !== "nvim" && args[0] !== "opencode") throw new Error("Invalid publisher")
    publish(socket, from, args[0], JSON.parse(await Bun.stdin.text()))
  } else if (command === "unregister") {
    if (from && (args[0] === "nvim" || args[0] === "opencode")) unpublish(socket, from, args[0], Number(args[1]))
  } else if (command === "choices") {
    result = choices(socket, args[0] as Kind, directory(1), from)
  } else if (command === "resolve") {
    result = resolve(socket, args[0] as Kind, directory(1), from, pick)
  } else if (command === "show") {
    show(socket, args[0] as Kind, directory(1), from, { pick, client, session })
  } else if (command === "review-prompt") {
    result = commentPrompt(resolveReview(socket, directory(0), from, { selectedPane: pick }).session_file)
  } else if (command === "editor") {
    const targetFile = args[0]
    if (!targetFile) throw new Error("Missing file path")
    const snapshot = isTuicrSnapshot(targetFile)
    const dir = snapshot
      ? (from ? directoryForPane(socket, from) : process.cwd())
      : path.dirname(realpathSync(targetFile))
    const target = await ensureNvim(socket, dir, from, client)
    openFile(socket, target, targetFile, line, client, true)
  } else {
    throw new Error("Usage: project-tools {register|unregister|choices|resolve|show|review-prompt|editor}")
  }
  if (result !== undefined) console.log(typeof result === "string" ? result : JSON.stringify(result))
}

if (import.meta.main) main().catch(error => {
  console.error(`project-tools: ${error.message}`)
  if (tmuxSocket() && process.argv[2] !== "editor") {
    try { tmux(tmuxSocket(), ["display-message", `project-tools: ${error.message}`]) } catch {}
  }
  process.exitCode = 1
})
