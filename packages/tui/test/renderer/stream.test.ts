import { afterEach, describe, expect, test, vi } from "vitest"
import { Node } from "../../src/core/node.ts"
import { createAsync, memo } from "../../src/core/reactive.ts"
import { loadKittyGraphics, resetKittyGraphics } from "../../src/image/kitty.ts"
import { Renderer } from "../../src/renderer/renderer.ts"
import { text } from "../../src/widgets/text.ts"
import { MockReader, MockWriter } from "./mock.ts"

const terminals: Renderer["terminal"][] = []
afterEach(() => {
  for (const terminal of terminals) terminal.stop()
  terminals.length = 0
  resetKittyGraphics()
})

function mount(cols = 20, rows = 10, altScreen = false) {
  const stdout = new MockWriter(cols, rows)
  const renderer = new Renderer({ altScreen, hookSignals: false, stdin: new MockReader(), stdout })
  const { stream, terminal } = renderer
  terminals.push(terminal)
  terminal.start()
  stdout.clear()
  // Tests exercise Stream in isolation (no Renderer present). Self-
  // schedule on `"dirty"` so `stream.add(...)` still eventually renders
  // when awaiting microtasks, mirroring the Renderer's behaviour.
  let scheduled = false
  renderer.on("dirty", () => {
    if (scheduled) return
    scheduled = true
    queueMicrotask(() => {
      scheduled = false
      void stream.render()
    })
  })
  return { stdout, stream, terminal, renderer }
}

// Drain enough microtasks that the scheduled render + flush chain
// completes. Four ticks covers schedule → flush() → await render() →
// write loop.
async function drain() {
  // Sequential awaits (not Promise.all) — each one drains one microtask
  // tick, which is exactly the point.
  for (let i = 0; i < 18; i++) await Promise.resolve()
}

async function detectGraphics(renderer: Renderer, name: string) {
  const probe = vi.spyOn(renderer.queries, "xtVersion").mockResolvedValue({
    kind: "dcs",
    name,
    payload: `>|${name}`,
    sequence: `\x1bP>|${name}\x1b\\`,
    type: "term-response",
  })
  try {
    return await loadKittyGraphics(renderer.queries)
  } finally {
    probe.mockRestore()
  }
}

test("reuses non-inline placements across stream repaints", async () => {
  const { renderer, stdout, stream } = mount(20, 5, true)
  await detectGraphics(renderer, "wezterm")
  const place = "\x1b_Ga=p,i=42,p=7,C=1,c=4,q=2,r=1\x1b\\"
  class ImageRow extends Node {
    protected _render() {
      return [`  ${place}    `]
    }
  }
  stream.append(() => new ImageRow({}))
  await stream.render()
  expect(stdout.all).toContain(`\x1b[5;3H${place}`)
  expect(stream.rows).toEqual(["      "])

  stdout.clear()
  stream.invalidate()
  await stream.render()
  expect(stdout.all).not.toContain("\x1b_G")

  stdout.clear()
  stream.append(() => text("new row"))
  await stream.render()
  expect(stdout.all).toContain(`\x1b[4;3H${place}`)
  expect(stdout.all).not.toContain("\x1b_Ga=d")
})

test("uses native scroll for fully visible images and crops at either edge", async () => {
  const { renderer, stdout, stream } = mount(20, 5, true)
  const kitty = await detectGraphics(renderer, "zellij")
  // PNG passthrough uses the supplied dimensions; this test only records commands.
  const { imageId } = (await kitty.transmitOnce({
    data: new Uint8Array([42]),
    format: "png",
    height: 100,
    type: "image",
    width: 100,
  }))!
  const place = `\x1b_Ga=p,i=${imageId},p=7,C=1,c=4,q=2,r=2\x1b\\`
  class ImageRows extends Node {
    protected _render() {
      return [`${place}    `, "    "]
    }
  }
  stream.append(() => text("a\nb\nc\nd"))
  stream.append(() => new ImageRows({}))
  stream.append(() => text("e\nf\ng\nh"))
  await stream.render()

  await stream.scrollUp(2)
  await stream.render()
  stdout.clear()
  await stream.scrollUp(1)
  await stream.render()
  expect(stdout.all).toContain("\x1b[1T")
  expect(stdout.all).not.toContain("\x1b_G")

  stdout.clear()
  await stream.scrollDown(1)
  await stream.render()
  expect(stdout.all).toContain("\x1b[1S")
  expect(stdout.all).not.toContain("\x1b_G")

  stdout.clear()
  await stream.scrollTop()
  await stream.render()
  // Only the first image row fits above the bottom edge.
  expect(stdout.log.findLast((line) => line.includes("r=1,y=0,h=50"))).toContain(
    `\x1b[5;1H${place.replace("r=2", "r=1,y=0,h=50")}`
  )

  stdout.clear()
  await stream.scrollDown(1)
  await stream.render()
  const restored = `\x1b[4;1H${place}`
  expect(stdout.all).toContain(restored)
  const deletion = `\x1b_Ga=d,d=i,i=${imageId},p=7,q=2\x1b\\`
  expect(stdout.all.slice(0, stdout.all.indexOf(restored))).toContain(deletion)

  stdout.clear()
  await stream.scrollBottom()
  await stream.render()
  expect(stdout.all).toContain(`\x1b[1;1H${place.replace("r=2", "r=1,y=50,h=50")}`)
})

describe("Stream selection coordinates", () => {
  test("maps visible short stream rows between screen and stream coordinates", async () => {
    const { stream } = mount(20, 5)
    stream.append(() => text("a\nb\nc"))
    await stream.render()

    expect(stream.fromScreen({ col: 2, row: 3 })).toEqual({ col: 2, row: 1 })
    expect(stream.fromScreen({ col: 2, row: 5 })).toEqual({ col: 2, row: 3 })
    expect(stream.fromScreen({ col: 2, row: 2 })).toBeUndefined()
    expect(stream.toScreen({ col: 4, row: 2 })).toEqual({ col: 4, row: 4 })
    expect(stream.toScreen({ col: 4, row: 4 })).toEqual({ col: 4, row: 6 })
  })

  test("maps overflowed stream rows to document rows", async () => {
    const { stream } = mount(20, 5)
    stream.append(() => text("a\nb\nc\nd\ne\nf"))
    await stream.render()

    expect(stream.fromScreen({ col: 1, row: 1 })).toEqual({ col: 1, row: 2 })
    expect(stream.fromScreen({ col: 1, row: 5 })).toEqual({ col: 1, row: 6 })
    expect(stream.toScreen({ col: 1, row: 1 })).toEqual({ col: 1, row: 0 })
    expect(stream.toScreen({ col: 1, row: 2 })).toEqual({ col: 1, row: 1 })
    expect(stream.toScreen({ col: 1, row: 6 })).toEqual({ col: 1, row: 5 })
  })

  test("returns stream rows by document row", async () => {
    const { stream } = mount(20, 5)
    stream.append(() => text("a\nb\nc\nd\ne\nf"))
    await stream.render()

    expect(stream.getRow(1)).toBe("a")
    expect(stream.getRow(2)).toBe("b")
    expect(stream.getRow(6)).toBe("f")
    expect(stream.getRow(0)).toBeUndefined()
    expect(stream.getRow(7)).toBeUndefined()
  })
})

describe("Stream.flush — first render", () => {
  test("writes rows at scrollBottom inside a synchronized-output block", async () => {
    const { stdout, stream } = mount(20, 10)
    stream.append(() => text("hello"))
    await stream.render()
    expect(stdout.all).toContain("\x1b[?2026h")
    expect(stdout.all).toContain("\x1b[?2026l")
    expect(stdout.all).toContain("\x1b[10;1H")
    expect(stdout.all).toContain("hello")
  })

  test("a state mutation schedules a flush automatically", async () => {
    const { stdout, stream } = mount(20, 10)
    stream.append(() => text("hello"))
    await drain()
    expect(stdout.all).toContain("hello")
  })
})

describe("Stream.flush — tail growth", () => {
  test("re-renders with absolute-cursor rewrites when state mutates", async () => {
    const { stdout, stream } = mount(20, 10)
    const t = text("one")
    stream.append(() => t)
    await stream.render()
    stdout.clear()

    t.state.content = "two"
    await stream.render()
    expect(stdout.all).toContain("two")
    expect(stdout.all).toMatch(/\u001B\[\d+;1H/)
  })

  test("growing the tail by one row emits the new row through the bottom", async () => {
    const { stdout, stream } = mount(10, 10)
    const t = text("one")
    stream.append(() => t)
    await stream.render()
    stdout.clear()

    t.state.content = "aaaaaaaa bbbbbbbb"
    await stream.render()
    expect(stdout.all).toContain("aaaaaaaa")
    expect(stdout.all).toContain("bbbbbbbb")
  })
})

describe("Stream.flush — tail overflowing the live region", () => {
  test("new rows are emitted through the bottom", async () => {
    const { stdout, stream } = mount(20, 5) // liveHeight = 5
    const t = text("a\nb\nc")
    stream.append(() => t)
    await stream.render()
    stdout.clear()

    t.state.content = "a\nb\nc\nd\ne\nf"
    await stream.render()
    expect(stdout.all).toContain("d")
    expect(stdout.all).toContain("e")
    expect(stdout.all).toContain("f")
  })
})

describe("Stream.append — dropping the previous tail", () => {
  test("appending a new tail paints the new row through the bottom", async () => {
    const { stdout, stream } = mount(20, 10)
    stream.append(() => text("one"))
    await stream.render()
    stdout.clear()

    stream.append(() => text("two"))
    await stream.render()
    expect(stdout.all).toContain("two")
  })

  test("two appends in the same tick both make it on screen", async () => {
    // The previous Stream design tracked only a single live tail via a
    // bottom-anchored mirror; appending a second node before the first
    // had flushed would overwrite the first's state and its content
    // would never be painted. The #live queue fixes that — every
    // appended node is rendered before it's dropped from the queue.
    const { stdout, stream } = mount(20, 10)
    stream.append(() => text("one"))
    stream.append(() => text("two"))
    await drain()
    expect(stdout.all).toContain("one")
    expect(stdout.all).toContain("two")
  })
})

describe("Stream.onStart / onStop", () => {
  test("onStart mounts every tracked node; onStop unmounts them", async () => {
    const { stream, renderer } = mount(20, 10)
    const t = text("x")
    stream.append(() => t)
    // Before the surface is "running", appends don't trigger mount.
    expect(t.mounted).toBe(false)
    await renderer.emit("start")
    expect(t.mounted).toBe(true)
    expect(t.surface).toBe("stream")
    await renderer.emit("stop")
    expect(t.mounted).toBe(false)
  })

  test("append while running mounts immediately", async () => {
    const { stream, renderer } = mount(20, 10)
    await renderer.emit("start")
    const t = text("x")
    stream.append(() => t)
    expect(t.mounted).toBe(true)
  })
})

describe("Stream — async rendering", () => {
  test("stopping releases idle waits even with unfinished widget work", async () => {
    const renderer = new Renderer({
      hookSignals: false,
      stdin: new MockReader(),
      stdout: new MockWriter(40, 10),
    })
    const { stream } = renderer
    renderer.start()
    try {
      const work = Promise.withResolvers<string>()
      stream.append(() => text(createAsync(() => work.promise, { initialValue: "loading" })))
      expect(stream.pending).toBe(true)
      const waiting = stream.waitIdle()
      renderer.stop()
      expect(stream.pending).toBe(true)
      await waiting
      await stream.waitIdle()
      work.resolve("done")
    } finally {
      renderer.stop()
    }
  })

  test("single append: initial value paints first, resolved value paints after invalidation", async () => {
    const { stdout, stream } = mount(40, 10)
    let resolveWork: (v: string) => void = () => {}
    const work = new Promise<string>((r) => {
      resolveWork = r
    })
    stream.append(() => {
      const body = createAsync(() => work, { initialValue: "INIT" })
      const formatted = memo(() => `>${body()}<`)
      return text(formatted, { wrap: "none" })
    })

    await stream.render()
    expect(stdout.all).toContain(">INIT<")
    expect(stdout.all).not.toContain(">DONE<")

    stdout.clear()
    resolveWork("DONE")
    await drain()

    expect(stdout.all).toContain(">DONE<")
  })

  test("two sequential appends update independently after async invalidation", async () => {
    const { stdout, stream } = mount(40, 10)

    let resolveA: (v: string) => void = () => {}
    const workA = new Promise<string>((r) => {
      resolveA = r
    })
    stream.append(() => {
      const body = createAsync(() => workA, { initialValue: "A:INIT" })
      const formatted = memo(() => `>${body()}<`)
      return text(formatted, { wrap: "none" })
    })

    await stream.render()
    expect(stdout.all).toContain(">A:INIT<")

    stdout.clear()
    resolveA("A:DONE")
    await drain()
    expect(stdout.all).toContain(">A:DONE<")

    stdout.clear()
    let resolveB: (v: string) => void = () => {}
    const workB = new Promise<string>((r) => {
      resolveB = r
    })
    stream.append(() => {
      const body = createAsync(() => workB, { initialValue: "B:INIT" })
      const formatted = memo(() => `>${body()}<`)
      return text(formatted, { wrap: "none" })
    })

    await stream.render()
    expect(stdout.all).toContain(">B:INIT<")

    stdout.clear()
    resolveB("B:DONE")
    await drain()
    expect(stdout.all).toContain(">B:DONE<")
  })
})
