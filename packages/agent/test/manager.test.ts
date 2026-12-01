import { expect, test } from "vitest"
import { PermissionManager } from "../src/permissions/manager.ts"

const cwd = "/home/folke/projects/zaly"

test("one project root anchors the preset and relative rules, not the current directory", () => {
  const m = new PermissionManager({ cwd: `${cwd}/src`, root: cwd, read: { deny: ["docs"] } })
  expect(m.root).toBe(cwd)
  expect(m.check({ kind: "read", path: `${cwd}/docs/file` }).verdict).toBe("deny")
  expect(m.check({ kind: "read", path: `${cwd}/src/docs/file` }).verdict).toBe("allow")
})

test("rejects legacy options and non-literal paths at construction", () => {
  const legacy = { cwd, deny: ["read(/docs)"] }
  expect(() => new PermissionManager(legacy)).toThrow(/permissions.deny/)
  for (const path of ["**/.env", "../outside", "//old/absolute", ""]) {
    expect(() => new PermissionManager({ read: { deny: [path] } })).toThrow(/permissions.read.deny/)
  }
})

test("only read.allow accepts the read-all marker", () => {
  expect(() => new PermissionManager({ cwd, read: { deny: ["*"] } })).toThrow(
    /permissions.read.deny/
  )
  expect(() => new PermissionManager({ cwd, write: { allow: ["*"] } })).toThrow(
    /permissions.write.allow/
  )
  expect(() => new PermissionManager({ cwd, read: { allow: ["docs/*"] } })).toThrow(
    /permissions.read.allow/
  )
})

test("relative rules apply only to the project root", () => {
  const m = new PermissionManager({
    cwd,
    read: { deny: ["docs", "/etc/passwd"] },
  })
  expect(m.check({ kind: "read", path: `${cwd}/docs/file` }).verdict).toBe("deny")
  expect(m.check({ kind: "read", path: "/other/docs/file" }).verdict).toBe("allow")
  expect(m.check({ kind: "read", path: "/etc/passwd" }).verdict).toBe("deny")
  expect(m.check({ kind: "read", path: `${cwd}/etc/passwd` }).verdict).toBe("allow")
  expect(m.check({ kind: "read", path: "/docs/file" }).verdict).toBe("allow")
})
