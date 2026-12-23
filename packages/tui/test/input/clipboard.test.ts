import { Logger } from "@zaly/shared/logger"
import { mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { expect, test, vi } from "vitest"
import { clipboard, health } from "../../src/input/clipboard.ts"

test.skipIf(process.platform !== "linux")(
  "clipboard health reports fallback and missing integration",
  async () => {
    const dir = mkdtempSync(join(tmpdir(), "zaly-clipboard-"))
    const { DISPLAY, PATH, WAYLAND_DISPLAY } = process.env
    const bun = (globalThis as { Bun?: { which: (command: string) => string | undefined } }).Bun
    let xclip: string | undefined = undefined
    const lookup =
      bun &&
      vi.spyOn(bun, "which").mockImplementation((cmd) => (cmd === "xclip" ? xclip : undefined))
    const findings: string[] = []
    const logger = new Logger().attach("test", (entry) => {
      findings.push(`${entry.level}: ${entry.msg.join(" ")}`)
    })
    try {
      process.env.PATH = dir
      process.env.DISPLAY = ":0"
      process.env.WAYLAND_DISPLAY = "wayland-0"
      clipboard.reset()
      await health(logger)
      expect(findings).toContainEqual(
        expect.stringMatching(/^error: No system clipboard integration/)
      )

      xclip = join(dir, "xclip")
      writeFileSync(xclip, "", { mode: 0o755 })
      clipboard.reset()
      findings.length = 0
      await health(logger)
      expect(findings.filter((finding) => !finding.startsWith("info:"))).toEqual([
        "success: Using **xclip** for clipboard reads.",
        "warn: **wl-paste** not found in `$PATH`.",
      ])
    } finally {
      lookup?.mockRestore()
      for (const [key, value] of Object.entries({ DISPLAY, PATH, WAYLAND_DISPLAY })) {
        if (value === undefined) delete process.env[key]
        else process.env[key] = value
      }
      clipboard.reset()
      rmSync(dir, { force: true, recursive: true })
    }
  }
)

test.skipIf(process.platform !== "linux")(
  "Wayland text reads explicitly request text and never decode image bytes",
  async () => {
    const dir = mkdtempSync(join(tmpdir(), "zaly-clipboard-text-"))
    const env = {
      DISPLAY: process.env.DISPLAY,
      PATH: process.env.PATH,
      WAYLAND_DISPLAY: process.env.WAYLAND_DISPLAY,
    }
    const bun = (globalThis as { Bun?: { which: (command: string) => string | undefined } }).Bun
    const command = join(dir, "wl-paste")
    const lookup =
      bun &&
      vi.spyOn(bun, "which").mockImplementation((cmd) => (cmd === "wl-paste" ? command : undefined))
    const script = (text: string) =>
      `#!/bin/sh\nif [ "$*" = "--no-newline --type text" ]; then\n${text}\nelse\nprintf '\\211PNG\\r\\n'\nfi\n`
    try {
      process.env.PATH = dir
      process.env.WAYLAND_DISPLAY = "wayland-test"
      delete process.env.DISPLAY
      writeFileSync(command, script("exit 1"), { mode: 0o755 })
      clipboard.reset()
      await expect(clipboard.read("text")).resolves.toBeUndefined()
      writeFileSync(command, script("printf 'clipboard text'"), { mode: 0o755 })
      await expect(clipboard.read("text")).resolves.toEqual({
        kind: "text",
        text: "clipboard text",
      })
    } finally {
      lookup?.mockRestore()
      for (const [key, value] of Object.entries(env)) {
        if (value === undefined) delete process.env[key]
        else process.env[key] = value
      }
      clipboard.reset()
      rmSync(dir, { force: true, recursive: true })
    }
  }
)
