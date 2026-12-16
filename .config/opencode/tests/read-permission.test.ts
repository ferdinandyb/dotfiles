import { describe, it, expect } from "bun:test"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"

// ── what this guards ─────────────────────────────────────────────────────────
// opencode's Read tool evaluates the `permission.read` ruleset against a
// WORKTREE-RELATIVE path (packages/opencode/src/tool/shell -> tool/read.ts:257:
// `patterns: [path.relative(instance.worktree, filepath)]`). So the current
// repo's own .git is seen as ".git" / ".git/config" with NO leading slash.
//
// opencode's Wildcard.match compiles "**/.git" -> ^.*.*/\.git$ and "**/.git/**"
// -> ^.*.*/\.git/.*.*$ — both require a "/" BEFORE ".git", so the "**/" forms
// only catch NESTED repos and MISS the worktree-root .git. The bare ".git" /
// ".git/**" forms are therefore required. This test locks that in and proves it.

// Mirrors opencode v2 core/src/util/wildcard.ts + core/src/permission/policy.ts:
// path actions (read, edit, external_directory) are case-insensitive on macOS and Windows;
// shell/bash rules are case-insensitive on Windows only.
function wildcardMatch(input: string, pattern: string, ignoreCase: boolean): boolean {
  const normalized = input.replaceAll("\\", "/")
  let escaped = pattern
    .replaceAll("\\", "/")
    .replace(/[.+^${}()|[\]\\]/g, "\\$&")
    .replace(/\*/g, ".*")
    .replace(/\?/g, ".")
  if (escaped.endsWith(" .*")) escaped = escaped.slice(0, -3) + "( .*)?"
  return new RegExp("^" + escaped + "$", ignoreCase ? "si" : "s").test(normalized)
}

// String-aware JSONC -> JSON so we can load the REAL config (this test guards the
// live opencode.jsonc, not a copy — deleting the .git denies fails this test).
// String-aware so the `https://` in "$schema" is not mistaken for a // comment.
function stripJsonc(src: string): string {
  let out = ""
  let inStr = false
  for (let i = 0; i < src.length; ) {
    const c = src[i]
    if (inStr) {
      out += c
      if (c === "\\") {
        out += src[i + 1] ?? ""
        i += 2
        continue
      }
      if (c === '"') inStr = false
      i++
      continue
    }
    if (c === '"') {
      inStr = true
      out += c
      i++
      continue
    }
    if (c === "/" && src[i + 1] === "/") {
      i += 2
      while (i < src.length && src[i] !== "\n") i++
      continue
    }
    if (c === "/" && src[i + 1] === "*") {
      i += 2
      while (i < src.length && !(src[i] === "*" && src[i + 1] === "/")) i++
      i += 2
      continue
    }
    out += c
    i++
  }
  return out.replace(/,(\s*[}\]])/g, "$1") // drop trailing commas
}

type Rule = { action: string; resource: string; effect: string }

const CONFIG = path.resolve(import.meta.dir, "../opencode.jsonc")
const config = JSON.parse(
  stripJsonc(fs.readFileSync(CONFIG, "utf8")).replace('"disabled": {file:mcps/slack}', '"disabled": false'),
) as { permissions: Rule[] }

const PATH_IGNORE_CASE = process.platform === "win32" || process.platform === "darwin"
const SHELL_IGNORE_CASE = process.platform === "win32"

// Mirror opencode's evaluate(): last matching rule wins; default "ask".
const evaluate = (action: string, resource: string, ignoreCase: boolean): string =>
  config.permissions.findLast((rule) => {
    const pattern = action === "shell" ? rule.resource : rule.resource.replace(/^~\//, `${os.homedir()}/`)
    return wildcardMatch(action, rule.action, false) && wildcardMatch(resource, pattern, ignoreCase)
  })?.effect ?? "ask"

const evaluateRead = (p: string): string => evaluate("read", p, PATH_IGNORE_CASE)
const evaluateEdit = (p: string): string => evaluate("edit", p, PATH_IGNORE_CASE)
const evaluateExternalDir = (p: string): string => evaluate("external_directory", p, PATH_IGNORE_CASE)
const evaluateBash = (p: string): string => evaluate("shell", p, SHELL_IGNORE_CASE)

// ── the config actually denies .git (incl. worktree-relative root) ───────────

describe("read permission: .git denied via the live opencode.jsonc ruleset", () => {
  it.each([
    ".git", // worktree-root .git dir (the case the **/ forms miss)
    ".git/config",
    ".git/refs/heads/main",
    "sub/.git", // nested repo dir
    "sub/.git/config",
    "../other/.git/config", // external repo via relative path
  ])("denies %s", (p) => expect(evaluateRead(p)).toBe("deny"))

  it.each([
    ".gitignore",
    ".github/workflows/ci.yml",
    "src/git.ts",
    "notgit/file",
    "vendor/gitlib/index.ts",
    "README.md",
  ])("allows %s", (p) => expect(evaluateRead(p)).toBe("allow"))

  it.each([
    "server.pem",
    "tls/private.key",
    "cert.p12",
    "terraform.tfstate",
    "terraform.tfstate.backup",
    ".envrc",
    "sub/.envrc",
    "sub/secrets.py",
    "infra/secret.auto.tfvars",
  ])("denies secret/key/state read %s", (p) => expect(evaluateRead(p)).toBe("deny"))

  it("allows nested secret.auto.tfvars.example and .env example/sample/template", () => {
    expect(evaluateRead("infra/secret.auto.tfvars.example")).toBe("allow")
    expect(evaluateRead(".env.example")).toBe("allow")
    expect(evaluateRead(".env.sample")).toBe("allow")
    expect(evaluateRead(".env.template")).toBe("allow")
  })
})

describe("edit permission: .git denied via the live opencode.jsonc ruleset", () => {
  it.each([
    ".git",
    ".git/hooks/pre-commit",
    ".git/config",
    "sub/.git",
    "sub/.git/config",
    "../../../tmp/opencode/repo/.git/hooks/pre-commit",
  ])("denies edit to %s", (p) => expect(evaluateEdit(p)).toBe("deny"))

  it.each([".gitignore", ".github/workflows/ci.yml", "src/git.ts"])("does not deny edit to %s", (p) =>
    expect(evaluateEdit(p)).not.toBe("deny"),
  )
})

// ── scratch dirs ($TMPDIR/opencode, /tmp/opencode) must not prompt ───────────
// The file tools route out-of-worktree access through external_directory (an
// absolute `<dir>/*` glob, external-directory.ts:30-37); the edit/write tool ALSO
// asks `edit` with the WORKTREE-RELATIVE path (write.ts:56). AGENTS.md designates
// these as pre-approved scratch, so both gates must allow them.

describe("external_directory allows the scratch dirs, still asks elsewhere", () => {
  it.each([
    "/tmp/opencode/*",
    "/var/folders/n0/f7xs46gn6j55vqyj_vx94dgh0000gp/T/opencode/*",
    "/var/folders/n0/f7xs46gn6j55vqyj_vx94dgh0000gp/T/opencode/sc/C/*", // nested depth
  ])("allows %s", (p) => expect(evaluateExternalDir(p)).toBe("allow"))

  it.each([
    "/tmp/*", // /tmp itself is shared → not blanket-allowed
    "/tmp/reinc_cfg/*",
    "/var/folders/n0/f7xs46gn6j55vqyj_vx94dgh0000gp/T/notopencode/*",
    "/Users/bence.ferdinandy/elsewhere/*",
  ])("still asks %s", (p) => expect(evaluateExternalDir(p)).toBe("ask"))
})

it("allows the external tool-output directory but still asks for its parent", () => {
  const dataDir = path.join(os.homedir(), ".local/share/opencode")
  expect(evaluateExternalDir(path.join(dataDir, "tool-output", "*"))).toBe("allow")
  expect(evaluateExternalDir(path.join(dataDir, "*"))).toBe("ask")
})

describe("edit allows scratch paths (relative and V2 absolute)", () => {
  it.each([
    "../../../../../var/folders/n0/f7xs46gn6j55vqyj_vx94dgh0000gp/T/opencode/fel380_pr_body.md",
    "../../../tmp/opencode/test_git_config.sh",
    "/var/folders/n0/xxx/T/opencode/sc/D/cfg",
    "/tmp/opencode/note.md",
  ])("allows %s", (p) => expect(evaluateEdit(p)).toBe("allow"))

  it("does not blanket-allow an unrelated out-of-worktree path", () =>
    expect(evaluateEdit("../../some/other/place/file.txt")).not.toBe("allow"))
})

describe("bash permission: native opencode.jsonc hard-denies and push=ask", () => {
  it.each([
    "terraform apply -auto-approve",
    "terraform destroy",
    "git add -A",
    "git add .",
    "yadm add --all",
    "taskagent undo",
    "taskagent config foo",
    "taskagent rc.confirmation=off list",
    "task 1 done",
  ])("natively denies %s", (cmd) => expect(evaluateBash(cmd)).toBe("deny"))

  it.each(["sudo ls", "git push origin main", "yadm push", "task list", 'taskagent add "Fix undo"', "git add -a"])(
    "keeps %s as ask",
    (cmd) => expect(evaluateBash(cmd)).toBe("ask"),
  )
})
