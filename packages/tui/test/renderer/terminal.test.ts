import { afterEach, describe, expect, test, vi } from "vitest"
import { Terminal } from "../../src/renderer/terminal.ts"
import { MockReader, MockWriter } from "./mock.ts"

const terminals: Terminal[] = []
afterEach(() => {
  for (const terminal of terminals) terminal.stop()
  terminals.length = 0
  vi.restoreAllMocks()
})

function makeTerminal(cols = 80, rows = 24, reserveBottom = 0) {
  const stdout = new MockWriter(cols, rows)
  const stdin = new MockReader()
  const terminal = new Terminal({ hookSignals: false, reserveBottom, stdin, stdout })
  terminals.push(terminal)
  return { stdout, terminal }
}

describe("Terminal geometry", () => {
  test("reports cols/rows from stdout and computes scrollBottom from reserveBottom", () => {
    const { terminal } = makeTerminal(120, 40, 3)
    expect(terminal.cols).toBe(120)
    expect(terminal.rows).toBe(40)
    expect(terminal.scrollBottom).toBe(37) // 40 - 3
    expect(terminal.footerTop).toBe(38) // first footer row
  })

  test("scrollBottom floors at 1 when reserveBottom >= rows", () => {
    const { terminal } = makeTerminal(80, 5, 99)
    expect(terminal.scrollBottom).toBe(1)
  })
})

describe("Terminal cursor lifecycle", () => {
  test("sets native shape, visibility, and resets the shape on stop", () => {
    const { stdout, terminal } = makeTerminal()
    terminal.start()
    stdout.clear()
    terminal.setCursor({ col: 3, row: 2, style: "bar" })
    expect(stdout.all).toBe("\x1b[2;3H\x1b[6 q\x1b[?25h")
    stdout.clear()
    terminal.setCursor({ col: 4, row: 2, style: "bar" })
    expect(stdout.all).toBe("\x1b[2;4H")
    stdout.clear()
    terminal.setCursor()
    expect(stdout.all).toBe("\x1b[?25l")
    stdout.clear()
    terminal.setCursor({ col: 4, row: 2, style: "underline" })
    expect(stdout.all).toBe("\x1b[2;4H\x1b[4 q\x1b[?25h")
    stdout.clear()
    terminal.stop()
    expect(stdout.all).toContain("\x1b[0 q\x1b[?25h")
    stdout.clear()
    terminal.hideCursor()
    terminal.setCursor({ col: 1, row: 1, style: "block" })
    expect(stdout.all).toBe("")
    terminal.start()
    stdout.clear()
    terminal.setCursor({ col: 1, row: 1, style: "bar" })
    expect(stdout.all).toBe("\x1b[1;1H\x1b[6 q\x1b[?25h")
  })
})

describe("Terminal.start / stop", () => {
  test("emits hide-cursor, DECAWM off, and DECSTBM when a footer is reserved", () => {
    const { stdout, terminal } = makeTerminal(80, 20, 3)
    terminal.start()
    // Hide cursor + DECAWM off.
    expect(stdout.all).toContain("\x1b[?25l")
    expect(stdout.all).toContain("\x1b[?7l")
    // DECSTBM bounds: [1, 17].
    expect(stdout.all).toContain("\x1b[1;17r")
    terminal.stop()
    // On stop: DECSTBM reset, DECAWM + cursor back on.
    expect(stdout.all).toContain("\x1b[r")
    expect(stdout.all).toContain("\x1b[?7h")
    expect(stdout.all).toContain("\x1b[?25h")
    expect(stdout.all).toContain("\x1b[?2031l")
  })

  test("no DECSTBM emitted when reserveBottom is 0", () => {
    const { stdout, terminal } = makeTerminal(80, 20, 0)
    terminal.start()
    expect(stdout.all).not.toMatch(/\u001B\[\d+;\d+r/)
    terminal.stop()
  })

  test("setReserveBottom re-issues DECSTBM after start", () => {
    const { stdout, terminal } = makeTerminal(80, 20, 0)
    terminal.start()
    stdout.clear()
    terminal.setReserveBottom(4)
    expect(stdout.all).toContain("\x1b[1;16r")
    expect(terminal.scrollBottom).toBe(16)
  })
})

describe("Terminal OSC output", () => {
  test("sets the title and sends a notification", () => {
    const { stdout, terminal } = makeTerminal()
    terminal.start()
    stdout.clear()
    terminal.setTitle("Zaly — review")
    terminal.notify("Review complete")
    expect(stdout.all).toBe("\x1b]2;Zaly — review\x1b\\\x1b]9;Review complete\x1b\\")
  })

  test("keeps control characters out of OSC payloads", () => {
    const { stdout, terminal } = makeTerminal()
    terminal.start()
    stdout.clear()
    terminal.setTitle("first\x07second\x1b[31m")
    terminal.notify("first\nsecond\u009c")
    expect(stdout.all).toBe("\x1b]2;first second [31m\x1b\\\x1b]9;first second \x1b\\")
  })
})

describe("Terminal.sync", () => {
  test("wraps a block of writes with ?2026h / ?2026l", () => {
    const { stdout, terminal } = makeTerminal()
    terminal.start()
    stdout.clear()
    terminal.sync(() => terminal.write("hello"))
    expect(stdout.all).toBe(`\x1b[?2026hhello\x1b[?2026l`)
  })

  test("still emits the terminator if the callback throws", () => {
    const { stdout, terminal } = makeTerminal()
    terminal.start()
    expect(() =>
      terminal.sync(() => {
        terminal.write("x")
        throw new Error("boom")
      })
    ).toThrow("boom")
    expect(stdout.all.endsWith("\x1b[?2026l")).toBe(true)
  })
})

describe("Terminal.suspend", () => {
  test.skipIf(process.platform === "win32")(
    "waits for SIGCONT and removes its signal listener",
    async () => {
      const { terminal, stdout } = makeTerminal()
      const listeners = process.listenerCount("SIGCONT")
      const kill = vi.spyOn(process, "kill").mockImplementation((pid, signal) => {
        expect(pid).toBe(process.pid)
        expect(signal).toBe("SIGTSTP")
        expect(process.listenerCount("SIGCONT")).toBe(listeners + 1)
        return true
      })
      const pending = terminal.suspend()
      expect(kill).toHaveBeenCalledTimes(1)
      process.emit("SIGCONT")
      await pending
      expect(process.listenerCount("SIGCONT")).toBe(listeners)
      // The renderer owns releasing/restoring modes around this operation.
      expect(stdout.all).toBe("")
    }
  )

  test.skipIf(process.platform === "win32")(
    "removes the signal listener when suspension fails",
    async () => {
      const { terminal } = makeTerminal()
      const listeners = process.listenerCount("SIGCONT")
      vi.spyOn(process, "kill").mockImplementation(() => {
        throw new Error("suspend failed")
      })
      await expect(terminal.suspend()).rejects.toThrow("suspend failed")
      expect(process.listenerCount("SIGCONT")).toBe(listeners)
    }
  )

  test("does not send signals or add listeners on Windows", async () => {
    const { terminal } = makeTerminal()
    const platform = Object.getOwnPropertyDescriptor(process, "platform")!
    const listeners = process.listenerCount("SIGCONT")
    const kill = vi.spyOn(process, "kill")
    Object.defineProperty(process, "platform", { ...platform, value: "win32" })
    try {
      await terminal.suspend()
      expect(kill).not.toHaveBeenCalled()
      expect(process.listenerCount("SIGCONT")).toBe(listeners)
    } finally {
      Object.defineProperty(process, "platform", platform)
    }
  })
})
