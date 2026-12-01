import type { PermissionRequest } from "@zaly/agent"
import type { Config } from "@zaly/config"
import type { App } from "../src/app/app.ts"

import { expect, test, vi } from "vitest"
import { allow } from "../src/app/permissions.ts"

test.each([
  ["write", "/repo/docs", "docs"],
  ["read", "/repo", "."],
  ["write", "/repo/~/docs", "./~/docs"],
  ["read", "/repo-neighbor/docs", "../repo-neighbor/docs"],
  ["read", "/", ".."],
  ["network", "registry.npmjs.org:443", "registry.npmjs.org:443"],
] as const)("saves %s access to %s as %s", async (kind, path, rule) => {
  const access = { kind, path }
  const req: PermissionRequest = {
    access,
    ask: "Allow access?",
    reason: "No grant",
    suggestions: [{ access }],
  }
  const invalidate = vi.fn()
  const update = vi.fn<(patch: (prev?: Config) => Config, scope: "project") => Promise<void>>(
    async () => {}
  )
  const app = {
    agent: { ctx: { invalidate } },
    ctx: { config: { paths: { root: "/" }, project: { dir: "/repo/.zaly" }, update } },
    pick: async () => ({ value: { access } }),
  } as unknown as App

  expect(await allow(req, app)).toBe(true)
  const [patch, scope] = update.mock.calls[0]!
  expect(scope).toBe("project")
  expect(patch({ permissions: { [kind]: { allow: [rule] } } }).permissions?.[kind]?.allow).toEqual([
    rule,
  ])
  expect(invalidate).toHaveBeenCalledWith("permissions")
})
