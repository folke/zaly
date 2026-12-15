type Timing = {
  name: string
  start: number
  duration?: number
  children: Timing[]
}

export type Span = {
  duration: number
  span: <T>(name: string, fn: (span: Span) => T | PromiseLike<T>) => Promise<T>
}

export type Timings = ReturnType<typeof createTimings>
export function createTimings({ parallel = true }: { parallel?: boolean } = {}) {
  const origin = 0
  const roots: Timing[] = []

  function scope(children: Timing[], parent?: Timing): Span {
    return {
      get duration() {
        return parent?.duration ?? performance.now() - (parent?.start ?? origin)
      },
      async span(name, fn) {
        const timing: Timing = {
          children: [],
          name,
          start: performance.now() - origin,
        }
        children.push(timing)

        try {
          return await fn(scope(timing.children, timing))
        } finally {
          timing.duration = performance.now() - origin - timing.start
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

  function format(): string {
    const lines: string[] = []
    const now = performance.now() - origin

    function visit(timings: Timing[], prefix: string) {
      for (const [index, timing] of timings.entries()) {
        const last = index === timings.length - 1
        const duration = timing.duration ?? now - timing.start
        const running = timing.duration === undefined ? " (running)" : ""

        lines.push(
          `${prefix}${last ? "└─" : "├─"} ${timing.name}: ` +
            `${duration.toFixed(1)} ms ` +
            `(+${timing.start.toFixed(1)} ms)${running}`
        )
        visit(timing.children, prefix + (last ? "   " : "│  "))
      }
    }

    visit(roots, "")
    return lines.join("\n")
  }

  const root = scope(roots)
  return {
    all,
    get duration() {
      return root.duration
    },
    format,
    parallel,
    span: root.span,
  }
}
