import type { PermissionOptions } from "../src/permissions/index.ts"
import type { permissionPresets } from "../src/permissions/presets.ts"

import { expect, test } from "vitest"
import { PermissionManager } from "../src/permissions/manager.ts"

const cwd = "/home/folke/projects/zaly"

function manager(preset: keyof typeof permissionPresets, overrides?: Partial<PermissionOptions>) {
  return new PermissionManager({ cwd, preset, ...overrides })
}

test.each([
  ["strict", "ask", "ask"],
  ["readonly", "allow", "ask"],
  ["permissive", "allow", "allow"],
  ["yolo", "allow", "allow"],
] as const)("%s file policy", (preset, read, write) => {
  const m = manager(preset)
  expect(m.check({ kind: "read", path: `${cwd}/src/index.ts` }).verdict).toBe(read)
  expect(m.check({ kind: "write", path: `${cwd}/src/index.ts` }).verdict).toBe(write)
  expect(m.check({ kind: "read", path: `${cwd}/.env` }).verdict).toBe(read)
  expect(m.check({ kind: "write", path: `${cwd}/.env` }).verdict).toBe(write)
})

test("explicit denies win over presets and session grants", () => {
  const m = manager("yolo", { read: { deny: [".env"] } })
  const access = { kind: "read", path: `${cwd}/.env` } as const
  expect(m.check(access, [access]).verdict).toBe("deny")
  expect(m.shell(cwd, [access])?.denyRead).toEqual([access.path])
})

test("specific write grants and deny carve-outs reach Bash", () => {
  const m = manager("readonly", { write: { allow: ["docs", "docs/out/skip"], deny: ["docs/out"] } })
  expect(m.check({ kind: "write", path: `${cwd}/docs/a` }).verdict).toBe("allow")
  expect(m.check({ kind: "write", path: `${cwd}/docs/out/skip` }).verdict).toBe("deny")
  expect(m.shell(cwd)).toMatchObject({
    allowWrite: [`${cwd}/docs`],
    denyWrite: [`${cwd}/docs/out`],
  })
})
