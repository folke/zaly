import { afterEach, describe, expect, test, vi } from "vitest"
import { Node } from "../../src/core/node.ts"
import { createAsync, memo, onCleanup, signal } from "../../src/core/reactive.ts"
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
  test("onStop unmounts nodes materialized after start", async () => {
    const { stream, renderer } = mount(20, 10)
    const t = text("x")
    stream.append(() => t)
    // Before the surface is "running", appends don't trigger mount.
    expect(t.mounted).toBe(false)
    await renderer.emit("start")
    await stream.render()
    expect(t.mounted).toBe(true)
    expect(t.surface).toBe("stream")
    await renderer.emit("stop")
    expect(t.mounted).toBe(false)
  })

  test("append while running creates and mounts only on render", async () => {
    const { stream, renderer } = mount(20, 10)
    await renderer.emit("start")
    const t = text("x")
    const create = vi.fn(() => t)
    stream.append(create)
    expect(create).not.toHaveBeenCalled()
    await stream.render()
    expect(create).toHaveBeenCalledTimes(1)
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
      await renderer.render()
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

describe("Stream deferred fullscreen history", () => {
  function appendHistory(
    stream: Renderer["stream"],
    entries: readonly { create: () => Node | readonly Node[]; key: string }[]
  ) {
    for (const { create } of entries) stream.append(create, { revive: true, scrollback: false })
  }

  function history(count: number, content = (i: number) => `row ${i}`) {
    const factories = Array.from({ length: count }, (_, i) => vi.fn(() => text(content(i + 1))))
    const entries = factories.map((create, i) => ({ create, key: String(i + 1) }))
    const loaded = () => factories.filter((factory) => factory.mock.calls.length > 0).length
    return { entries, factories, loaded }
  }

  test("estimates deferred rows from the average materialized history entry", async () => {
    const { stream } = mount(20, 4, true)
    const { entries, loaded } = history(10, (i) => `${i}a\n${i}b`)
    const event = Promise.withResolvers<{ below: number; offset: number; total: number }>()
    stream.on("scroll", event.resolve)
    appendHistory(stream, entries)
    await stream.render()

    expect(await event.promise).toMatchObject({ below: 0, offset: 20, total: 20 })
    expect(loaded()).toBe(2)
  })

  test("lazily renders grouped nodes in order and skips empty groups", async () => {
    const { stream } = mount(20, 3, true)
    const first = vi.fn(() => text("first"))
    const empty = vi.fn(() => [] as const)
    const group = vi.fn(() => [text("second"), text("third")] as const)
    const tail = vi.fn(() => text("last"))
    appendHistory(stream, [
      { create: first, key: "first" },
      { create: empty, key: "empty" },
      { create: group, key: "group" },
      { create: tail, key: "tail" },
    ])
    expect(group).not.toHaveBeenCalled()

    await stream.render()
    expect(stream.rows).toEqual(["second", "third", "last"])
    expect(first).not.toHaveBeenCalled()
    expect(empty).not.toHaveBeenCalled()

    await stream.scrollTop()
    await stream.render()
    expect(stream.rows).toEqual(["first", "second", "third"])
    await stream.scrollBottom()
    await stream.render()
    expect(stream.rows).toEqual(["second", "third", "last"])
    for (const create of [first, empty, group, tail]) expect(create).toHaveBeenCalledTimes(1)
  })

  test("keeps grouped nodes mounted until their async work settles", async () => {
    const { stream, renderer } = mount(20, 3, true)
    await renderer.emit("start")
    const work = Promise.withResolvers<string>()
    const cleanup = vi.fn()
    const mounted = vi.fn()
    const unmounted = vi.fn()
    appendHistory(stream, [
      {
        create: () => {
          onCleanup(cleanup)
          return [
            text("first").on("mount", mounted).on("unmount", unmounted),
            text(createAsync(() => work.promise, { initialValue: "loading" }))
              .on("mount", mounted)
              .on("unmount", unmounted),
          ]
        },
        key: "group",
      },
    ])

    await stream.render()
    expect(stream.rows).toEqual(["first", "loading"])
    expect(mounted).toHaveBeenCalledTimes(2)
    expect(unmounted).not.toHaveBeenCalled()
    expect(cleanup).not.toHaveBeenCalled()

    const idle = stream.waitIdle()
    work.resolve("done")
    await idle
    expect(stream.rows).toEqual(["first", "done"])
    expect(unmounted).not.toHaveBeenCalled()
    stream.reset()
    expect(unmounted).toHaveBeenCalledTimes(2)
    expect(cleanup).toHaveBeenCalledTimes(1)
  })

  test("keeps the visible block anchored when an earlier block in the same entry grows", async () => {
    const { stream, renderer } = mount(20, 2, true)
    await renderer.emit("start")
    const [expanded, setExpanded] = signal(false)
    appendHistory(stream, [
      {
        create: () => [text(() => (expanded() ? "first\noutput\nmore" : "first")), text("second")],
        key: "group",
      },
      ...history(4).entries,
    ])
    await stream.render()
    await stream.scrollTop()
    await stream.render()
    await stream.scrollDown(1)
    await stream.render()
    expect(stream.rows).toEqual(["second", "row 1"])
    setExpanded(true)
    await stream.render()
    expect(stream.rows).toEqual(["second", "row 1"])
    setExpanded(false)
    await stream.render()
    expect(stream.rows).toEqual(["second", "row 1"])
    stream.reset()
  })

  test("keeps the top of an entry visible when it expands at the viewport start", async () => {
    const { stream, renderer } = mount(20, 3, true)
    await renderer.emit("start")
    const [expanded, setExpanded] = signal(false)
    appendHistory(stream, [
      {
        create: () => text(() => (expanded() ? "tool\noutput 1\noutput 2\noutput 3" : "tool")),
        key: "tool",
      },
      ...history(6).entries,
    ])
    await stream.render()
    await stream.scrollTop()
    await stream.render()
    expect(stream.rows).toEqual(["tool", "row 1", "row 2"])

    setExpanded(true)
    await stream.render()
    expect(stream.rows).toEqual(["tool", "output 1", "output 2"])
    stream.reset()
  })

  test("keeps the next entry at the same screen row when a late attachment adds rows above it", async () => {
    const { stream, renderer } = mount(20, 3, true)
    await renderer.emit("start")
    const [loaded, setLoaded] = signal(false)
    appendHistory(stream, [
      {
        create: () =>
          text(() => (loaded() ? "intro\nimage 1\nimage 2\nimage 3\nend" : "intro\nend")),
        key: "attachment",
      },
      ...history(6).entries,
    ])
    await stream.render()
    await stream.scrollTop()
    await stream.render()
    await stream.scrollDown(1)
    await stream.render()
    expect(stream.rows).toEqual(["end", "row 1", "row 2"])

    setLoaded(true)
    await stream.render()
    expect(stream.rows).toEqual(["end", "row 1", "row 2"])
    stream.reset()
  })

  test("moves one row when an attachment grows during an upward scroll", async () => {
    const { stream, renderer } = mount(20, 3, true)
    await renderer.emit("start")
    const [loaded, setLoaded] = signal(false)
    appendHistory(stream, [
      {
        create: () =>
          text(() => (loaded() ? "intro\nimage 1\nimage 2\nimage 3\nend" : "intro\nend")),
        key: "attachment",
      },
      ...history(6).entries,
    ])
    await stream.render()
    await stream.scrollTop()
    await stream.render()
    await stream.scrollDown(2)
    await stream.render()
    expect(stream.rows).toEqual(["row 1", "row 2", "row 3"])

    const scroll = stream.scrollUp(1)
    setLoaded(true)
    await scroll
    await stream.render()
    expect(stream.rows).toEqual(["end", "row 1", "row 2"])
    stream.reset()
  })

  test("finishes half-page scrolls when a tall entry reflows mid-animation", async () => {
    const { stream, renderer } = mount(20, 8, true)
    await renderer.emit("start")
    const [expanded, setExpanded] = signal(false)
    const rows = Array.from({ length: 30 }, (_, i) => `row ${i + 1}`)
    appendHistory(stream, [
      {
        create: () => text(() => [...rows, ...(expanded() ? ["extra"] : [])].join("\n")),
        key: "tool",
      },
    ])
    await stream.render()
    await stream.scrollTop()
    await stream.render()
    const down = stream.scrollDown()
    setExpanded(true)
    await down
    await stream.render()
    expect(stream.rows).toEqual(rows.slice(4, 12))

    const up = stream.scrollUp()
    setExpanded(false)
    await up
    await stream.render()
    expect(stream.rows).toEqual(rows.slice(0, 8))
    stream.reset()
  })

  test("releases fullscreen entries after an unloaded scrollback gap", async () => {
    const { stream, renderer } = mount(20, 4, true)
    await renderer.emit("start")
    appendHistory(stream, history(20).entries)
    await stream.render()
    await stream.scrollTop()
    await stream.render()

    const skipped = vi.fn(() => text("skipped"))
    for (let i = 0; i < 10; i++) stream.append(skipped, { revive: true })
    await stream.render()
    expect(skipped).not.toHaveBeenCalled()
    await stream.scrollBottom()
    await stream.render()
    expect(skipped).toHaveBeenCalledTimes(4)

    let mounted = 0
    for (let i = 0; i < 20; i++) {
      stream.append(
        () => {
          mounted++
          onCleanup(() => {
            mounted--
          })
          return text(`new ${i}`)
        },
        { revive: true }
      )
      await stream.render()
    }
    expect(stream.rows).toEqual(["new 16", "new 17", "new 18", "new 19"])
    expect(mounted).toBe(6)
    expect(skipped).toHaveBeenCalledTimes(4)
    stream.reset()
    expect(mounted).toBe(0)
  })

  test("caches a failed factory without blocking the rest of the stream", async () => {
    const { stream, renderer } = mount(40, 4, true)
    const report = vi.fn()
    renderer.logger.attach("tui", report)
    const error = new Error("broken plugin widget")
    const cleanup = vi.fn()
    const create = vi.fn(() => {
      onCleanup(cleanup)
      throw error
    })
    stream.append(() => text("before"))
    stream.append(create, { revive: true })
    stream.append(() => text("after"))
    await stream.render()

    const rows = stream.rows.map((row) => row.replace(/\x1b\[[\d;]*m/g, ""))
    expect(rows).toEqual(["before", "[Widget creation failed]", "after"])
    expect(cleanup).toHaveBeenCalledTimes(1)
    expect(report).toHaveBeenCalledWith(
      expect.objectContaining({ level: "error", msg: ["Stream widget creation failed:", error] }),
      renderer.logger
    )

    stream.append(() => text("new output"))
    await stream.render()
    expect(stream.rows.at(-1)).toBe("new output")
    expect(create).toHaveBeenCalledTimes(1)
    expect(report).toHaveBeenCalledTimes(1)
    stream.reset()
  })

  test("revives offscreen entries with current reactive state", async () => {
    const { stream, renderer } = mount(20, 2, true)
    await renderer.emit("start")
    const [label, setLabel] = signal("initial")
    const cleanup = vi.fn()
    const tail = vi.fn(() => {
      onCleanup(cleanup)
      return text(() => label())
    })
    appendHistory(stream, [...history(20).entries, { create: tail, key: "tail" }])
    await stream.render()
    setLabel("visible update")
    await stream.render()
    expect(stream.rows).toEqual(["row 20", "visible update"])
    expect(tail).toHaveBeenCalledTimes(1)

    await stream.scrollTop()
    await stream.render()
    expect(cleanup).toHaveBeenCalledTimes(1)
    setLabel("offscreen update")
    await stream.render()
    expect(tail).toHaveBeenCalledTimes(1)

    await stream.scrollBottom()
    await stream.render()
    expect(stream.rows).toEqual(["row 20", "offscreen update"])
    expect(tail).toHaveBeenCalledTimes(2)
    stream.reset()
  })

  test("fills the viewport from the tail, then loads older entries as needed", async () => {
    const { stream, renderer } = mount(20, 5, true)
    const { entries, factories, loaded } = history(100)
    appendHistory(stream, entries)
    expect(loaded()).toBe(0)
    await stream.render()

    expect(stream.rows).toEqual(["row 96", "row 97", "row 98", "row 99", "row 100"])
    expect(loaded()).toBe(5)

    const from = stream.fromScreen({ col: 1, row: 1 })!
    renderer.selection.selection = {
      dragging: false,
      from,
      surface: "stream",
      to: { ...from, col: 7 },
    }
    await stream.scrollUp(2)
    await stream.render()
    expect(stream.rows).toEqual(["row 94", "row 95", "row 96", "row 97", "row 98"])
    const selected = renderer.selection.selection.from
    expect(stream.toScreen(selected)?.row).toBe(3)
    expect(stream.getRow(selected.row)).toBe("row 96")
    expect(loaded()).toBe(7)

    stream.append(() => text("new tail"))
    await stream.render()
    expect(stream.rows).toEqual(["row 94", "row 95", "row 96", "row 97", "row 98"])
    await stream.scrollBottom()
    await stream.render()
    expect(stream.rows).toEqual(["row 97", "row 98", "row 99", "row 100", "new tail"])
    expect(loaded()).toBe(7)
    for (const factory of factories.slice(-7)) expect(factory).toHaveBeenCalledTimes(1)
  })

  test("keeps prepended entries before eager entries and scrolls through tall entries by row", async () => {
    const { stream } = mount(20, 4, true)
    const { entries, loaded } = history(20, (i) => `${i}a\n${i}b\n${i}c\n${i}d`)
    appendHistory(stream, entries)
    stream.append(() => text("live"))
    await stream.render()
    expect(stream.rows).toEqual(["20b", "20c", "20d", "live"])
    expect(loaded()).toBe(1)

    await stream.scrollUp(1)
    await stream.render()
    expect(stream.rows).toEqual(["20a", "20b", "20c", "20d"])

    await stream.scrollTop()
    await stream.render()
    expect(stream.rows).toEqual(["1a", "1b", "1c", "1d"])
    expect(loaded()).toBe(2)

    await stream.scrollBottom()
    await stream.render()
    expect(stream.rows).toEqual(["20b", "20c", "20d", "live"])
    expect(loaded()).toBe(2)
  })

  test("reflows cached history on resize without loading offscreen entries", async () => {
    const { stream, stdout } = mount(20, 2, true)
    const { entries, factories, loaded } = history(10, () => "one two three four")
    appendHistory(stream, entries)
    await stream.render()
    expect(loaded()).toBe(2)

    stdout.columns = 10
    stream.onResize()
    await stream.render()
    expect(stream.rows.map((row) => row.trimEnd())).toEqual(["one two", "three four"])
    expect(loaded()).toBe(2)
    expect(factories[9]).toHaveBeenCalledTimes(1)
    expect(factories[8]).toHaveBeenCalledTimes(1)
  })

  test("fills additional rows after a resize and drops unmaterialized entries on reset", async () => {
    const { stream, terminal } = mount(20, 6, true)
    terminal.setReserveBottom(4)
    const { entries, loaded } = history(20)
    appendHistory(stream, entries)
    await stream.render()
    expect(stream.rows).toEqual(["row 19", "row 20"])
    expect(loaded()).toBe(2)

    terminal.setReserveBottom(0)
    stream.onResize()
    await stream.render()
    expect(stream.rows).toEqual(["row 15", "row 16", "row 17", "row 18", "row 19", "row 20"])
    expect(loaded()).toBe(6)

    stream.reset()
    stream.append(() => text("new session"))
    await stream.render()
    expect(stream.rows).toEqual(["new session"])
    expect(loaded()).toBe(6)
  })
})
