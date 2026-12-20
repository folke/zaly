import { realpathSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "pathe"
import { expect, test } from "vitest"
import { fetchDestination } from "../src/permissions/hosts.ts"
import { PermissionManager } from "../src/permissions/manager.ts"

const cwd = join(realpathSync(tmpdir()), "zaly-manager-workspace", "project")

test("one project root anchors the preset and relative rules, not the current directory", () => {
  const m = new PermissionManager({ cwd: `${cwd}/src`, root: cwd, read: { deny: ["docs"] } })
  expect(m.root).toBe(cwd)
  expect(m.check({ kind: "read", path: `${cwd}/docs/file` }).verdict).toBe("deny")
  expect(m.check({ kind: "read", path: `${cwd}/src/docs/file` }).verdict).toBe("allow")
})

test("rejects legacy options and non-literal paths at construction", () => {
  const legacy = { cwd, deny: ["read(/docs)"] }
  expect(() => new PermissionManager(legacy)).toThrow(/permissions.deny/)
  for (const path of ["**/.env", "//old/absolute", ""]) {
    expect(() => new PermissionManager({ read: { deny: [path] } })).toThrow(/permissions.read.deny/)
  }
})

test("relative rules can grant or deny access in a sibling project", () => {
  const m = new PermissionManager({
    cwd: `${cwd}/src`,
    root: cwd,
    write: { allow: ["../sibling"], deny: ["../sibling/private"] },
  })
  expect(m.check({ kind: "write", path: `${cwd}/../sibling/file` }).verdict).toBe("allow")
  expect(m.check({ kind: "write", path: `${cwd}/../sibling/private/file` }).verdict).toBe("deny")
  expect(m.check({ kind: "write", path: `${cwd}/sibling/file` }).verdict).toBe("ask")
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

test.each([
  ["https://example.com", "ask"],
  ["https://api.example.com", "allow"],
  ["https://api.example.com:443/path", "allow"],
  ["http://api.example.com", "ask"],
  ["https://blocked.example.com", "deny"],
  ["http://example.org", "allow"],
  ["https://example.org:8443", "allow"],
  ["http://[0:0:0:0:0:0:0:1]:3000", "allow"],
])("applies host and effective port rules to %s", (url, verdict) => {
  const m = new PermissionManager({
    cwd,
    network: {
      allow: ["*.example.com:443", "example.org", "[::1]:3000"],
      deny: ["blocked.example.com"],
    },
    preset: "readonly",
  })
  expect(m.check({ kind: "network", path: fetchDestination(new URL(url)) }).verdict).toBe(verdict)
})

test("network denies override preset allows and keep yolo sandboxed", () => {
  const m = new PermissionManager({ cwd, network: { deny: ["*"] }, preset: "yolo" })
  expect(m.check({ kind: "network", path: "example.com:443" }).verdict).toBe("deny")
  expect(m.shell(cwd)?.network).toEqual({ allow: ["*"], deny: ["*"] })
})

test("network rules reject URLs and ask lists", () => {
  expect(
    () => new PermissionManager({ cwd, network: { allow: ["https://example.com/"] } })
  ).toThrow(/permissions.network.allow/)
  const invalid = { cwd, network: { allow: [], ask: ["*"] } }
  expect(() => new PermissionManager(invalid)).toThrow(/permissions.network.ask/)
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
