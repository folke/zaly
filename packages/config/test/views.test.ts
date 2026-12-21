import { Logger } from "@zaly/shared/logger"
import { mkdtempSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "pathe"
import { expect, test, vi } from "vitest"
import { ConfigManager } from "../src/config.ts"
import { defaultSettings } from "../src/defaults.ts"
import { validateConfig } from "../src/schemas/config.ts"
import { resolveStreamMode, resolveStreamView, validateViewCycle } from "../src/views.ts"

test("stream modes use the last matching glob and fall back to the view mode", () => {
  const view = {
    mode: "preview",
    reasoning: "hidden",
    tool: { "*": "compact", "read*": "full", read: "preview" },
  } as const
  expect(resolveStreamMode(view)).toBe("preview")
  expect(resolveStreamMode(view, "reasoning")).toBe("hidden")
  expect(resolveStreamMode(view, "tool", "bash")).toBe("compact")
  expect(resolveStreamMode(view, "tool", "read_file")).toBe("full")
  expect(resolveStreamMode(view, "tool", "read")).toBe("preview")
  expect(resolveStreamMode({ mode: "full", tool: { read: "compact" } }, "tool", "write")).toBe(
    "full"
  )
  expect(resolveStreamMode({}, "tool", "write")).toBe("preview")
})

test("every registered stream category can have independent overrides", () => {
  const view = {
    mode: "preview",
    message: { "notice:*": "hidden" },
    "session:custom": { "todo:*": "compact" },
    "session:state": { "todo:*": "full" },
  } as const
  expect(resolveStreamMode(view, "message", "notice:background")).toBe("hidden")
  expect(resolveStreamMode(view, "session:custom", "todo:list")).toBe("compact")
  expect(resolveStreamMode(view, "session:state", "todo:list")).toBe("full")
})

test("unknown active views fall back to the first cycle entry, not record insertion order", () => {
  const ui = { ...defaultSettings.ui, viewCycle: ["compact", "full"] }
  expect(resolveStreamView(ui, "missing")).toBe(ui.views.compact)
  expect(resolveStreamView(ui, "full")).toBe(ui.views.full)
})

test("cycles must be nonempty, unique, and reference defined merged views", () => {
  expect(() => validateViewCycle([])).toThrow("at least one view")
  expect(() => validateViewCycle(["preview", "preview"])).toThrow("unique")
  expect(() => validateViewCycle(["missing"], defaultSettings.ui.views)).toThrow("undefined views")
  expect(() => validateViewCycle(["preview"], defaultSettings.ui.views)).not.toThrow()
  // Partial files can refer to a view supplied by another layer.
  expect(() => validateViewCycle(["custom"])).not.toThrow()
})

test("only renderer values migrate from ui.mode, preserving an explicit renderer", () => {
  expect(validateConfig({ ui: { mode: "scrollback" } }).ui).toEqual({ renderer: "scrollback" })
  expect(validateConfig({ ui: { mode: "scrollback", renderer: "fullscreen" } }).ui).toEqual({
    renderer: "fullscreen",
  })
  expect(() => validateConfig({ ui: { mode: "preview" } })).toThrow()
})

test.each([false, true])("removed reasoning setting is handled even when it is %s", (reasoning) => {
  const warn = vi.spyOn(console, "warn").mockImplementation(() => {})
  try {
    expect(validateConfig({ ui: { reasoning, collapsedTools: [] } }).ui).toEqual({})
    expect(warn).toHaveBeenCalledTimes(2)
  } finally {
    warn.mockRestore()
  }
})

test("effective configuration validates view references after merging layers", async () => {
  const dir = mkdtempSync(join(tmpdir(), "zaly-views-"))
  const previous = { ZALY_CONFIG: process.env.ZALY_CONFIG, ZALY_STATE: process.env.ZALY_STATE }
  process.env.ZALY_CONFIG = join(dir, "config")
  process.env.ZALY_STATE = join(dir, "state")
  try {
    const valid = await ConfigManager.load({
      cwd: dir,
      logger: new Logger(),
      settings: { ui: { viewCycle: ["focus"], views: { focus: { mode: "compact" } } } },
    })
    expect(valid.$.ui.views.focus).toEqual({ mode: "compact" })
    const invalid = await ConfigManager.load({
      cwd: dir,
      logger: new Logger(),
      settings: { ui: { viewCycle: ["missing"] } },
    })
    expect(() => invalid.$).toThrow("undefined views")
  } finally {
    for (const [key, value] of Object.entries(previous)) {
      if (value === undefined) delete process.env[key]
      else process.env[key] = value
    }
    rmSync(dir, { force: true, recursive: true })
  }
})

test("a view fallback cannot hide the entire stream, but category overrides can", () => {
  expect(() => validateConfig({ ui: { views: { focus: { mode: "hidden" } } } })).toThrow()
  const view = { mode: "preview", reasoning: "hidden", tool: { "*": "hidden" } }
  expect(validateConfig({ ui: { views: { focus: view } } }).ui?.views?.focus).toEqual(view)
})
