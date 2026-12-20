import type { App } from "../src/app/app.ts"

import { afterEach, expect, test, vi } from "vitest"
import { appActions } from "../src/app/actions.ts"

function setup() {
  let released = false
  const suspend = vi.fn(async () => {})
  const withTerminal = vi.fn(async (fn: () => Promise<void>) => {
    released = true
    try {
      await fn()
    } finally {
      released = false
    }
  })
  const app = { renderer: { terminal: { mouse: false, suspend }, withTerminal } } as unknown as App
  const action = appActions({ app })["app.suspend"]
  return { action, released: () => released, suspend, withTerminal }
}

afterEach(() => vi.restoreAllMocks())

test.skipIf(process.platform === "win32")(
  "suspend delegates to Terminal with the UI released and no command",
  async () => {
    const { action, released, suspend, withTerminal } = setup()
    const resumed = Promise.withResolvers<void>()
    suspend.mockImplementation(async () => {
      expect(released()).toBe(true)
      await resumed.promise
    })
    expect(action.keys).toEqual(["ctrl-z"])
    expect(action).not.toHaveProperty("cmd")
    const pending = action.fn()
    await Promise.resolve()
    expect(suspend).toHaveBeenCalledTimes(1)
    expect(released()).toBe(true)
    resumed.resolve()
    await pending
    expect(withTerminal).toHaveBeenCalledTimes(1)
    expect(released()).toBe(false)
  }
)

test.skipIf(process.platform === "win32")("a failed suspend restores the terminal", async () => {
  const { action, released, suspend, withTerminal } = setup()
  suspend.mockRejectedValue(new Error("suspend failed"))
  await expect(action.fn()).rejects.toThrow("suspend failed")
  expect(withTerminal).toHaveBeenCalledTimes(1)
  expect(released()).toBe(false)
})

test("suspend is unbound and does not release the UI on Windows", async () => {
  const platform = Object.getOwnPropertyDescriptor(process, "platform")!
  Object.defineProperty(process, "platform", { ...platform, value: "win32" })
  try {
    const { action, suspend, withTerminal } = setup()
    expect(action.keys).toEqual([])
    expect(action).not.toHaveProperty("cmd")
    await action.fn()
    expect(suspend).not.toHaveBeenCalled()
    expect(withTerminal).not.toHaveBeenCalled()
  } finally {
    Object.defineProperty(process, "platform", platform)
  }
})
