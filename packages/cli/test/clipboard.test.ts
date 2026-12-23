import { Logger } from "@zaly/shared/logger"
import { clipboard } from "@zaly/tui/clipboard"
import { expect, test, vi } from "vitest"
import { App } from "../src/app/app.ts"

test("clipboard writes can be quiet while ordinary copies retain notifications", async () => {
  const write = vi.spyOn(clipboard, "write").mockResolvedValue(true)
  const notify = vi.fn()
  const logger = new Logger()
  const error = vi.spyOn(logger, "error")
  const app = { ctx: { logger }, notify } as unknown as App
  try {
    await App.prototype.yank.call(app, "quiet", { notify: false })
    expect(write).toHaveBeenCalledWith("quiet")
    expect(notify).not.toHaveBeenCalled()
    await App.prototype.yank.call(app, "normal")
    expect(notify).toHaveBeenCalledOnce()
    expect(notify).toHaveBeenCalledWith("Copied 6 characters to clipboard", expect.any(Object))
    write.mockRejectedValueOnce(new Error("clipboard unavailable"))
    await expect(
      App.prototype.yank.call(app, "failure", { notify: false })
    ).resolves.toBeUndefined()
    expect(error).toHaveBeenCalledOnce()
    expect(notify).toHaveBeenCalledOnce()
  } finally {
    write.mockRestore()
    error.mockRestore()
  }
})
