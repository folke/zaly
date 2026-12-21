import type { ActionCtx } from "@zaly/tui"

import { expect, test, vi } from "vitest"
import { appActions } from "../src/app/actions.ts"
import { toolApp } from "./helpers/tool-app.ts"

const key = { id: "app.view", key: {}, source: "key" } as ActionCtx
const picker = { id: "app.view", source: "programmatic" } as ActionCtx

function setup() {
  const app = toolApp({ views: { debug: { mode: "full" } } })
  const notify = vi.fn()
  const pick = vi.fn(async (_options: unknown) => undefined as { name: string } | undefined)
  Object.assign(app, { notify, pick, renderer: { ctx: {}, terminal: { mouse: false } } })
  const action = appActions({ app })["app.view"]
  return { action, app, notify, pick }
}

test("Ctrl+O follows the configured cycle and returns from a picker-only view", async () => {
  const { action, app } = setup()
  app.$.ui.viewCycle = ["preview", "compact", "full"]
  await action.fn(key)
  expect(app.state.view).toBe("compact")
  await action.fn(key)
  expect(app.state.view).toBe("full")
  app.state.view = "debug"
  await action.fn(key)
  expect(app.state.view).toBe("preview")
})

test("a one-view cycle is a no-op", async () => {
  const { action, app, notify } = setup()
  app.$.ui.viewCycle = ["preview"]
  await action.fn(key)
  expect(app.state.view).toBe("preview")
  expect(notify).not.toHaveBeenCalled()
})

test("the picker lists all views, starts at the active one, and can be cancelled", async () => {
  const { action, app, pick, notify } = setup()
  app.state.view = "compact"
  pick.mockResolvedValueOnce({ name: "debug" })
  await action.fn(picker)
  expect(app.state.view).toBe("debug")
  const options = pick.mock.calls[0][0] as { active: number; items: { name: string }[] }
  expect(options.items[options.active].name).toBe("compact")
  expect(options.items.some((item) => item.name === "debug")).toBe(true)
  notify.mockClear()
  await action.fn(picker)
  expect(app.state.view).toBe("debug")
  expect(notify).not.toHaveBeenCalled()
})
