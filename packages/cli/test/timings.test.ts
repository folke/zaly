import { expect, test, vi } from "vitest"
import { createTimings } from "../src/core/timings.ts"

test("span duration includes time outside children without counting overlapping work twice", async () => {
  const now = vi.spyOn(performance, "now").mockReturnValue(10)
  const timings = createTimings()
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
  const timings = createTimings({ parallel: false })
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
  expect(timings.format()).not.toContain("second")
  first.resolve(42)
  await secondStarted.promise
  expect(events).toEqual(["first", "second"])
  second.resolve("done")
  expect(await result).toEqual([42, "done"])
  expect(timings.format()).not.toContain("(running)")
})

test("parallel mode starts all tasks immediately and preserves result order", async () => {
  const timings = createTimings({ parallel: true })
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
  const timings = createTimings({ parallel })
  const result: [number, string, boolean] = await timings.all([
    () => Promise.resolve(42),
    () => "done",
    () => Promise.resolve(true),
  ])
  expect(result).toEqual([42, "done", true])
  expect(await timings.all([])).toEqual([])
})

test("a serial rejection prevents later tasks from starting", async () => {
  const timings = createTimings({ parallel: false })
  const later = vi.fn(() => "must not run")
  const failure = new Error("failed")
  await expect(timings.all([() => Promise.reject(failure), later])).rejects.toBe(failure)
  expect(later).not.toHaveBeenCalled()
})

test("a synchronous serial failure prevents later tasks from starting", async () => {
  const timings = createTimings({ parallel: false })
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
  const timings = createTimings({ parallel: true })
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
