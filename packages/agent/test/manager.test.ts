import { describe, expect, test } from "vitest"
import { PermissionManager } from "../src/permissions/manager.ts"

const cwd = "/home/folke/projects/zaly"

describe("PermissionManager — workspaces", () => {
  test("auto-includes cwd as the first workspace", () => {
    const m = new PermissionManager({ cwd })
    expect(m.workspaces[0]).toBe(cwd)
  })

  test("does not duplicate cwd when passed explicitly", () => {
    const m = new PermissionManager({ cwd, workspaces: [cwd] })
    expect(m.workspaces.filter((w) => w === cwd)).toHaveLength(1)
  })

  test("addWorkspace resolves relative paths against cwd", () => {
    const m = new PermissionManager({ cwd })
    m.addWorkspace("docs")
    expect(m.workspaces).toContain(`${cwd}/docs`)
  })

  test("addWorkspace is idempotent", () => {
    const m = new PermissionManager({ cwd })
    m.addWorkspace("docs")
    m.addWorkspace("docs")
    expect(m.workspaces.filter((w) => w === `${cwd}/docs`)).toHaveLength(1)
  })

  test("removeWorkspace drops a previously added entry", () => {
    const m = new PermissionManager({ cwd })
    m.addWorkspace("docs")
    m.removeWorkspace("docs")
    expect(m.workspaces).not.toContain(`${cwd}/docs`)
  })

  test("removeWorkspace on a non-member is a no-op", () => {
    const m = new PermissionManager({ cwd })
    const before = [...m.workspaces]
    m.removeWorkspace("never-added")
    expect([...m.workspaces]).toEqual(before)
  })
})

test("rejects legacy options and non-literal paths at construction", () => {
  const legacy = { cwd, deny: ["read(/docs)"] }
  expect(() => new PermissionManager(legacy)).toThrow(/permissions.deny/)
  for (const path of ["**/.env", "../outside", "//old/absolute", ""]) {
    expect(() => new PermissionManager({ read: { deny: [path] } })).toThrow(/permissions.read.deny/)
  }
})

test("relative rules expand for each workspace; absolute rules do not", () => {
  const m = new PermissionManager({
    cwd,
    read: { deny: ["docs", "/etc/passwd"] },
    workspaces: ["/other"],
  })
  expect(m.check({ kind: "read", path: `${cwd}/docs/file` }).verdict).toBe("deny")
  expect(m.check({ kind: "read", path: "/other/docs/file" }).verdict).toBe("deny")
  expect(m.check({ kind: "read", path: "/etc/passwd" }).verdict).toBe("deny")
  expect(m.check({ kind: "read", path: `${cwd}/etc/passwd` }).verdict).toBe("allow")
  expect(m.check({ kind: "read", path: "/docs/file" }).verdict).toBe("ask")
})
