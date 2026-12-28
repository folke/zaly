export type Timing = {
  name: string
  start: number
  duration?: number
  children: Timing[]
}

export type Span = {
  duration: number
  span: <T>(name: string, fn: (span: Span) => T | PromiseLike<T>) => Promise<T>
}

export type Debug = ReturnType<typeof createDebug>

export function createDebug({ parallel = true }: { parallel?: boolean } = {}) {
  const roots: Timing[] = []

  function scope(children: Timing[], parent?: Timing): Span {
    return {
      get duration() {
        return parent?.duration ?? performance.now() - (parent?.start ?? 0)
      },
      async span(name, fn) {
        const timing: Timing = {
          children: [],
          name,
          start: performance.now(),
        }
        children.push(timing)

        try {
          return await fn(scope(timing.children, timing))
        } finally {
          timing.duration = performance.now() - timing.start
        }
      },
    }
  }

  async function all<const T extends readonly (() => unknown)[]>(
    tasks: T
  ): Promise<{ -readonly [K in keyof T]: Awaited<ReturnType<T[K]>> }> {
    let results: unknown[]
    if (parallel) {
      results = await Promise.all(tasks.map(async (task) => task()))
    } else {
      results = []
      for (const task of tasks) {
        // oxlint-disable-next-line no-await-in-loop
        results.push(await task())
      }
    }
    return results as { -readonly [K in keyof T]: Awaited<ReturnType<T[K]>> }
  }

  const root = scope(roots)
  return {
    all,
    formatModules: () => import("./debug/format.ts").then(({ formatModules }) => formatModules()),
    formatTimings: () =>
      import("./debug/format.ts").then(({ formatTimings }) => formatTimings(roots)),
    parallel,
    span: root.span,
  }
}
