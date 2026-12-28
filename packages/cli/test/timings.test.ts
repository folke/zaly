import { expect, test, vi } from "vitest"
import { createDebug } from "../src/core/debug.ts"
import { formatModules } from "../src/core/debug/format.ts"

test("module display groups files, collapses paths, and shortens Bun store paths", () => {
  expect(
    formatModules(
      [
        "/repo/packages/tui/src/widgets/text.ts",
        "/repo/packages/tui/src/widgets/input.ts",
        "/repo/packages/cli/src/main.ts",
        "/repo/node_modules/.bun/citty@0.2.2/node_modules/citty/dist/index.mjs",
        "/repo/node_modules/.bun/@scope+pkg@1.2.3/node_modules/@scope/pkg/index.js",
      ],
      "/repo"
    )
  ).toBe(
    [
      "Loaded modules: 5 files (directory tree, not import order)",
      "├─ node_modules (2)",
      "│  ├─ @scope+pkg@1.2.3/index.js",
      "│  └─ citty@0.2.2/dist/index.mjs",
      "└─ packages (3)",
      "   ├─ cli/src/main.ts",
      "   └─ tui/src/widgets (2)",
      "      ├─ input.ts",
      "      └─ text.ts",
    ].join("\n")
  )
})

test("module display keeps versions distinct and ignores duplicate paths", () => {
  const first = "/repo/node_modules/.bun/citty@0.2.2/node_modules/citty/dist/index.mjs"
  const second = "/repo/node_modules/.bun/citty@0.3.0/node_modules/citty/dist/index.mjs"
  const tree = formatModules([first, second, first], "/repo")
  expect(tree).toContain("Loaded modules: 2 files")
  expect(tree).toContain("citty@0.2.2/dist/index.mjs")
  expect(tree).toContain("citty@0.3.0/dist/index.mjs")
  expect(tree).not.toContain(".bun")
  expect(formatModules([], "/repo")).toBe(
    "Loaded modules: 0 files (directory tree, not import order)"
  )
})

test("span duration includes time outside children without counting overlapping work twice", async () => {
  const now = vi.spyOn(performance, "now").mockReturnValue(10)
  const timings = createDebug()
  try {
    const span = await timings.span("parent", async (parent) => {
      now.mockReturnValue(20)
      const first = Promise.withResolvers<void>()
      const child = parent.span("first", () => first.promise)
      now.mockReturnValue(30)
      const second = parent.span("second", () => {})
      now.mockReturnValue(60)
      await second
      first.resolve()
      await child
      now.mockReturnValue(80)
      expect(parent.duration).toBe(70)
      return parent
    })
    now.mockReturnValue(100)
    expect(span.duration).toBe(70)
  } finally {
    now.mockRestore()
  }
})

test("serial mode defers each task and its span until the previous task finishes", async () => {
  const timings = createDebug({ parallel: false })
  const first = Promise.withResolvers<number>()
  const second = Promise.withResolvers<string>()
  const secondStarted = Promise.withResolvers<void>()
  const events: string[] = []
  const result = timings.all([
    () =>
      timings.span("first", () => {
        events.push("first")
        return first.promise
      }),
    () =>
      timings.span("second", () => {
        events.push("second")
        secondStarted.resolve()
        return second.promise
      }),
  ])

  expect(events).toEqual(["first"])
  expect(await timings.formatTimings()).not.toContain("second")
  first.resolve(42)
  await secondStarted.promise
  expect(events).toEqual(["first", "second"])
  second.resolve("done")
  expect(await result).toEqual([42, "done"])
  expect(await timings.formatTimings()).not.toContain("(running)")
})

test("parallel mode starts all tasks immediately and preserves result order", async () => {
  const timings = createDebug({ parallel: true })
  const first = Promise.withResolvers<number>()
  const second = Promise.withResolvers<string>()
  const events: string[] = []
  const result = timings.all([
    () => {
      events.push("first")
      return first.promise
    },
    () => {
      events.push("second")
      return second.promise
    },
  ])

  expect(events).toEqual(["first", "second"])
  second.resolve("done")
  first.resolve(42)
  expect(await result).toEqual([42, "done"])
})

test.each([false, true])("preserves heterogeneous tuple types (parallel: %s)", async (parallel) => {
  const timings = createDebug({ parallel })
  const result: [number, string, boolean] = await timings.all([
    () => Promise.resolve(42),
    () => "done",
    () => Promise.resolve(true),
  ])
  expect(result).toEqual([42, "done", true])
  expect(await timings.all([])).toEqual([])
})

test("a serial rejection prevents later tasks from starting", async () => {
  const timings = createDebug({ parallel: false })
  const later = vi.fn(() => "must not run")
  const failure = new Error("failed")
  await expect(timings.all([() => Promise.reject(failure), later])).rejects.toBe(failure)
  expect(later).not.toHaveBeenCalled()
})

test("a synchronous serial failure prevents later tasks from starting", async () => {
  const timings = createDebug({ parallel: false })
  const later = vi.fn(() => "must not run")
  const failure = new Error("failed")
  await expect(
    timings.all([
      () => {
        throw failure
      },
      later,
    ])
  ).rejects.toBe(failure)
  expect(later).not.toHaveBeenCalled()
})

test("a synchronous parallel failure is captured without preventing other tasks from starting", async () => {
  const timings = createDebug({ parallel: true })
  const later = vi.fn(() => "done")
  const failure = new Error("failed")
  await expect(
    timings.all([
      () => {
        throw failure
      },
      later,
    ])
  ).rejects.toBe(failure)
  expect(later).toHaveBeenCalledOnce()
})
