import type { Node } from "../../src/core/node.ts"

import { EventEmitter } from "node:events"
import { describe, expect, test, vi } from "vitest"
import { createRenderer } from "../../src/index.ts"
import { box } from "../../src/widgets/box.ts"
import { input } from "../../src/widgets/input.ts"
import { text } from "../../src/widgets/text.ts"
import { MockReader, MockWriter } from "./mock.ts"

async function renderer() {
  return createRenderer({
    hookSignals: false,
    stdin: new MockReader(),
    stdout: new MockWriter(40, 20),
  })
}

test("start and stop do not leak unhandled rejection listeners", async () => {
  const r = await renderer()
  const before = process.listenerCount("unhandledRejection")
  for (let i = 0; i < 2; i++) {
    r.start()
    try {
      expect(process.listenerCount("unhandledRejection")).toBe(before + 1)
    } finally {
      r.stop()
    }
    expect(process.listenerCount("unhandledRejection")).toBe(before)
  }
})

test("negotiates Kitty Shift+Enter and restores keyboard mode during terminal handoff", async () => {
  const stdin = Object.assign(new EventEmitter(), { isTTY: true })
  const stdout = new MockWriter()
  const r = await createRenderer({ altScreen: true, hookSignals: false, stdin, stdout })
  const composer = input({ cursor: 2, value: "hi" })
  const submitted: string[] = []
  composer.on("submit", ({ value }) => submitted.push(value))
  r.ui.root.add(composer)
  r.start()
  try {
    expect(stdout.all).toContain("\x1b[?u")
    expect(stdout.all).not.toContain("\x1b[>1u")
    stdin.emit("data", "\x1b[?0u")
    await r.render()
    expect(stdout.all).toContain("\x1b[>1u")
    r.input.focus(composer)
    stdin.emit("data", "\x1b[13;2u")
    expect(composer.state.value).toBe("hi\n")
    stdin.emit("data", "\r")
    expect(submitted).toEqual(["hi\n"])

    stdout.clear()
    await r.withTerminal(async () => {
      expect(stdout.all).toMatch(/\x1b\[<1u[\s\S]*\x1b\[\?1049l/)
      stdout.clear()
    })
    expect(stdout.all).toMatch(/\x1b\[\?1049h[\s\S]*\x1b\[\?u/)
    stdin.emit("data", "\x1b[?0u")
    await r.render()
    expect(stdout.all).toContain("\x1b[>1u")
  } finally {
    r.stop()
  }
  expect(stdout.all).toMatch(/\x1b\[<1u[\s\S]*\x1b\[\?1049l/)
})

test("does not enable Kitty keyboard mode after the renderer stops", async () => {
  const stdin = Object.assign(new EventEmitter(), { isTTY: true })
  const stdout = new MockWriter()
  const r = await createRenderer({ hookSignals: false, stdin, stdout })
  r.start()
  stdin.emit("data", "\x1b[?0u")
  r.stop()
  await Promise.resolve()
  expect(stdout.all).not.toContain("\x1b[>1u")
  expect(stdout.all).not.toContain("\x1b[<1u")
})

test("withTerminal pauses painting and restores the mounted UI after failure", async () => {
  const stdout = new MockWriter(40, 20)
  const r = await createRenderer({ hookSignals: false, stdin: new MockReader(), stdout })
  const n = input({ value: "before" })
  r.ui.root.add(n)
  r.start()
  try {
    await r.render()
    await expect(
      r.withTerminal(async () => {
        expect(n.mounted).toBe(true)
        expect(stdout.all).toContain("\x1b_Ga=d,d=a,q=2\x1b\\")
        expect(stdout.all).not.toContain("\x1b_Ga=d,d=A,q=2\x1b\\")
        stdout.clear()
        n.state.value = "after"
        await r.render()
        expect(stdout.all).toBe("")
        throw new Error("editor failed")
      })
    ).rejects.toThrow("editor failed")
    await r.render()
    expect(n.mounted).toBe(true)
    expect(stdout.all).toContain("after")
    expect(stdout.all).not.toContain("\x1b_Ga=d,d=A,q=2\x1b\\")
  } finally {
    r.stop()
  }
  expect(stdout.all).toContain("\x1b_Ga=d,d=A,q=2\x1b\\")
})

test("stdin inactivity ends an unfinished paste without cutting off active chunks", async () => {
  const stdin = new EventEmitter()
  const r = await createRenderer({ hookSignals: false, stdin, stdout: new MockWriter() })
  r.start()
  const dispatch = vi.spyOn(r.input, "dispatch")
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] })
  try {
    stdin.emit("data", "\x1b[200~hello")
    vi.advanceTimersByTime(750)
    stdin.emit("data", " world")
    vi.advanceTimersByTime(750)
    expect(dispatch).not.toHaveBeenCalled()
    vi.advanceTimersByTime(250)
    expect(dispatch).toHaveBeenCalledTimes(1)
    expect(dispatch).toHaveBeenCalledWith({ text: "hello world", type: "paste" })
    stdin.emit("data", "x")
    expect(dispatch).toHaveBeenLastCalledWith(expect.objectContaining({ type: "key" }))
  } finally {
    r.stop()
    vi.useRealTimers()
  }
})

describe("renderer.getNode — lookup by id", () => {
  test("finds a node tagged with id anywhere in the UI tree", async () => {
    const r = await renderer()
    const a = input().id("editor")
    r.ui.root.add(box({}, a))
    expect(r.getNode("editor")).toBe(a)
  })

  test("finds a node tagged with id attached to the stream", async () => {
    const r = await renderer()
    const t = text("hi").id("greeting")
    r.stream.append(() => t)
    expect(r.getNode("greeting")).toBe(t)
  })

  test("returns undefined when nothing matches", async () => {
    const r = await renderer()
    expect(r.getNode("nope")).toBeUndefined()
  })
})

describe("renderer.findNode — filter by type or predicate", () => {
  test("string argument matches node.type", async () => {
    const r = await renderer()
    const a = input()
    const b = input()
    r.ui.root.add(box({}, a, box({}, b)))
    const found = r.findNode("input")
    expect(found).toHaveLength(2)
    expect(found).toContain(a)
    expect(found).toContain(b)
  })

  test("predicate receives every node and collects matches", async () => {
    const r = await renderer()
    const a = input().id("editor")
    const t = text("label")
    r.ui.root.add(box({}, t, a))
    // The UI root itself carries id="global" (so the router's scope
    // chain reaches it); exclude it to keep the assertion focused.
    const withId = r.findNode((n) => n.id() !== undefined && n !== r.ui.root)
    expect(withId).toEqual([a])
  })

  test("returns empty array when nothing matches", async () => {
    const r = await renderer()
    r.ui.root.add(box({}, text("x")))
    expect(r.findNode("input")).toEqual([])
  })
})

describe("renderer mouse routing", () => {
  test("routes scroll to stream scrolling and left drag to selection", async () => {
    const r = await renderer()
    const scroll = vi.spyOn(r.stream, "scroll").mockResolvedValue(undefined)

    r.input.dispatch({
      alt: false,
      ctrl: false,
      deltaY: 1,
      kind: "scroll",
      meta: false,
      shift: false,
      type: "mouse",
      x: 1,
      y: 1,
    })
    expect(scroll).toHaveBeenCalledWith(1)
    expect(r.selection.selection).toBeUndefined()

    r.input.dispatch({
      alt: false,
      button: "left",
      ctrl: false,
      kind: "down",
      meta: false,
      shift: false,
      type: "mouse",
      x: 2,
      y: 3,
    })
    r.input.dispatch({
      alt: false,
      button: "left",
      ctrl: false,
      kind: "drag",
      meta: false,
      shift: false,
      type: "mouse",
      x: 5,
      y: 6,
    })

    expect(r.selection.selection).toMatchObject({
      from: { col: 2, row: 3 },
      surface: "screen",
      to: { col: 5, row: 6 },
    })
    expect(scroll).toHaveBeenCalledTimes(1)
  })

  test("esc clears active selection", async () => {
    const r = await renderer()
    r.input.dispatch({
      alt: false,
      button: "left",
      ctrl: false,
      kind: "down",
      meta: false,
      shift: false,
      type: "mouse",
      x: 2,
      y: 3,
    })
    r.input.dispatch({
      alt: false,
      button: "left",
      ctrl: false,
      kind: "drag",
      meta: false,
      shift: false,
      type: "mouse",
      x: 5,
      y: 6,
    })
    expect(r.selection.selection).toBeDefined()

    r.input.dispatch({
      event: { alt: false, ctrl: false, meta: false, name: "esc", shift: false },
      type: "key",
    })

    expect(r.selection.selection).toBeUndefined()
  })
})

describe("renderer.walk — tree traversal", () => {
  test("visits every node in the UI tree depth-first, parents before children", async () => {
    const r = await renderer()
    const a = text("a")
    const b = text("b")
    const nested = box({}, a, b)
    r.ui.root.add(nested)
    const seen: Node[] = []
    r.walk((n) => {
      seen.push(n)
    })
    // ui.root, nested, a, b — ui.root included so callers can see
    // where they're walking.
    expect(seen[0]).toBe(r.ui.root)
    expect(seen).toContain(nested)
    expect(seen).toContain(a)
    expect(seen).toContain(b)
  })

  test('returning "stop" halts traversal', async () => {
    const r = await renderer()
    const a = text("a")
    const b = text("b")
    r.ui.root.add(box({}, a, b))
    const seen: Node[] = []
    r.walk((n) => {
      seen.push(n)
      if (seen.length === 2) return "stop"
    })
    expect(seen).toHaveLength(2)
  })

  test("walks stream-attached nodes too", async () => {
    const r = await renderer()
    const t = text("stream-side")
    r.stream.append(() => t)
    const seen: Node[] = []
    r.walk((n) => {
      seen.push(n)
    })
    expect(seen).toContain(t)
  })
})
