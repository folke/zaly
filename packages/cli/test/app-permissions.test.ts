import type { PermissionRequest, Suggestion } from "@zaly/agent"
import type { Config } from "@zaly/config"
import type { PickOpts } from "@zaly/tui/services/picker"
import type { Option } from "@zaly/tui/widgets/select"
import type { App } from "../src/app/app.ts"

import { createCtx } from "@zaly/tui"
import { defaultTheme as theme } from "@zaly/tui/themes"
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

type Item = Option & { value: boolean | Suggestion }

const mcpRequest: PermissionRequest = {
  access: { action: "example::list-items", kind: "mcp" },
  ask: "Allow MCP action?",
  desc: "List items",
  reason: "No grant",
}

function mockApp() {
  const pick = vi.fn<(opts: PickOpts<Item>) => Promise<Item | undefined>>()
  const update = vi.fn<(patch: (prev?: Config) => Config, scope: "project") => Promise<void>>(
    async () => {}
  )
  const invalidate = vi.fn()
  const app = {
    agent: { ctx: { invalidate } },
    ctx: { config: { project: { dir: "/repo/.zaly" }, update } },
    pick,
  } as unknown as App
  return { app, invalidate, pick, update }
}

test("displays MCP actions as text and saves exact MCP rules without disturbing other rules", async () => {
  const { app, invalidate, pick, update } = mockApp()
  const access = { action: "example::\x1b[31mlist-items\x1b[0m", kind: "mcp" } as const
  pick.mockImplementation(async ({ details, items }) => {
    if (!Array.isArray(items) || typeof details !== "function")
      throw new Error("Missing picker content")
    expect(items.map((item) => item.text)).toEqual([
      "Deny",
      "Allow once",
      "Always allow MCP action example::list-items in this project",
    ])
    const rows = await details().render(await createCtx({ theme, width: 100 }))
    expect(rows.join("\n")).toContain("example::list-items")
    expect(rows.join("\n")).not.toContain("\x1b]8;")
    return items[2]
  })

  expect(await allow({ ...mcpRequest, access, suggestions: [{ access }] }, app)).toBe(true)
  const [patch, scope] = update.mock.calls[0]!
  const prev: Config = {
    permissions: {
      mcp: { tools: { allow: ["other::action"], deny: ["example::delete"] } },
      read: { allow: ["docs"] },
    },
  }
  const next = patch(prev)
  expect(scope).toBe("project")
  expect(next.permissions).toEqual({
    ...prev.permissions,
    mcp: { tools: { allow: ["other::action", access.action], deny: ["example::delete"] } },
  })
  expect(patch(next)).toEqual(next)
  expect(invalidate).toHaveBeenCalledWith("permissions")
})

test("uses the turn flag, not the description, for the temporary grant label", async () => {
  const { app, pick, update } = mockApp()
  pick.mockImplementation(async ({ items }) => {
    if (!Array.isArray(items)) throw new Error("Missing picker items")
    expect(items[1].text).toBe("Allow for this turn")
    return items[1]
  })
  expect(await allow({ ...mcpRequest, desc: undefined, turn: true }, app)).toBe(true)
  expect(update).not.toHaveBeenCalled()
})

test("does not open a picker for a pre-aborted request", async () => {
  const { app, pick, update } = mockApp()
  expect(await allow({ ...mcpRequest, signal: AbortSignal.abort() }, app)).toBe(false)
  expect(pick).not.toHaveBeenCalled()
  expect(update).not.toHaveBeenCalled()
})

test.each([true, { access: mcpRequest.access }])(
  "ignores a selection after abort: %j",
  async (value) => {
    const { app, pick, update } = mockApp()
    const ac = new AbortController()
    pick.mockImplementation(async ({ signal }) => {
      expect(signal).toBe(ac.signal)
      ac.abort()
      return { text: "Selection", value }
    })
    expect(await allow({ ...mcpRequest, signal: ac.signal }, app)).toBe(false)
    expect(update).not.toHaveBeenCalled()
  }
)

test("does not persist a grant if aborted while waiting for the config update", async () => {
  const { app, invalidate, pick, update } = mockApp()
  const ac = new AbortController()
  pick.mockResolvedValue({ text: "Selection", value: { access: mcpRequest.access } })
  const save = vi.fn()
  update.mockImplementation(async (patch) => {
    ac.abort()
    save(patch())
  })
  expect(await allow({ ...mcpRequest, signal: ac.signal }, app)).toBe(false)
  expect(save).not.toHaveBeenCalled()
  expect(invalidate).not.toHaveBeenCalled()
})
