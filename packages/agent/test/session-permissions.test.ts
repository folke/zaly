import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync } from "node:fs"
import { homedir, tmpdir } from "node:os"
import { join } from "pathe"
import { afterEach, beforeEach, expect, test } from "vitest"
import { PermissionManager } from "../src/permissions/manager.ts"

let root: string
let cwd: string
let sessionDir: string

beforeEach(() => {
  root = realpathSync(mkdtempSync(join(tmpdir(), "zaly-session-permissions-")))
  cwd = join(root, "workspace")
  sessionDir = join(root, "sessions/current")
  mkdirSync(cwd)
  mkdirSync(sessionDir, { recursive: true })
})

afterEach(() => rmSync(root, { force: true, recursive: true }))

const presets = ["readonly", "permissive", "yolo"] as const

test.each(presets)("%s can read sessions and reference files without special grants", (preset) => {
  const permissions = new PermissionManager({ cwd, root: cwd, preset })
  for (const path of [
    sessionDir,
    join(sessionDir, "bash/output.log"),
    join(sessionDir, "fetch/output.md"),
    join(root, "sessions/other/output.log"),
    join(homedir(), "reference/docs.md"),
  ]) {
    expect(permissions.check({ kind: "read", path }).verdict).toBe("allow")
  }
  if (preset === "readonly")
    expect(permissions.check({ kind: "write", path: join(sessionDir, "output.log") }).verdict).toBe(
      "ask"
    )
})

test.each(presets)("%s explicit session read denies remain authoritative", (preset) => {
  const file = join(sessionDir, "fetch/private.json")
  for (const denied of [file, sessionDir, join(root, "sessions")]) {
    const permissions = new PermissionManager({ cwd, root: cwd, preset, read: { deny: [denied] } })
    expect(permissions.check({ kind: "read", path: file }).verdict).toBe("deny")
    expect(permissions.shell(cwd)?.denyRead).toContain(denied)
  }
})

test.skipIf(process.platform === "win32")("read denies follow symlinks out of a session", () => {
  const outside = join(root, "other-private")
  mkdirSync(outside)
  symlinkSync(outside, join(sessionDir, "external"), "dir")
  const permissions = new PermissionManager({
    cwd,
    root: cwd,
    preset: "readonly",
    read: { deny: [outside] },
  })
  expect(
    permissions.check({ kind: "read", path: join(sessionDir, "external/secret.txt") }).verdict
  ).toBe("deny")
})
