import { mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "pathe"
import { expect, test } from "vitest"
import { PermissionManager } from "../src/permissions/manager.ts"

test("denies win regardless of specificity and operation scopes are independent", () => {
  const cwd = join(realpathSync(tmpdir()), "zaly-files-workspace")
  const manager = new PermissionManager({
    cwd,
    read: { allow: ["docs/public"], deny: ["docs"] },
    write: { allow: ["docs"] },
  })
  expect(manager.check({ kind: "read", path: "docs/public/file" }).verdict).toBe("deny")
  expect(manager.check({ kind: "write", path: "docs/public/file" }).verdict).toBe("allow")
  expect(manager.check({ kind: "read", path: "docs-other/file" }).verdict).toBe("allow")
  expect(manager.search(cwd)).toEqual({ denyRead: [join(cwd, "docs")], kind: "exclude" })
})

test("checks resolved symlink targets for read and write", () => {
  const cwd = realpathSync(mkdtempSync(join(tmpdir(), "zaly-path-policy-")))
  const secret = join(cwd, "secret.txt")
  try {
    writeFileSync(secret, "sample")
    symlinkSync(secret, join(cwd, "alias.txt"), "file")
    const manager = new PermissionManager({
      cwd,
      preset: "permissive",
      read: { deny: ["secret.txt"] },
      write: { deny: ["secret.txt"] },
    })
    for (const kind of ["read", "write"] as const) {
      expect(manager.check({ kind, path: "alias.txt" }).verdict).toBe("deny")
    }
  } finally {
    rmSync(cwd, { force: true, recursive: true })
  }
})
