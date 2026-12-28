// oxlint-disable unicorn/no-await-expression-member
import type { ShikiWorkerRequest } from "@zaly/tui/shiki"

import { afterEach, expect, test, vi } from "vitest"
import { ShikiWorkerClient } from "../../src/shiki/client.ts"
import { defaultTheme } from "../../src/themes/registry.ts"
import { terminalTheme } from "../../src/themes/system.ts"

const originalWorker = Object.getOwnPropertyDescriptor(globalThis, "Worker")

afterEach(() => {
  vi.restoreAllMocks()
  if (originalWorker) Object.defineProperty(globalThis, "Worker", originalWorker)
  else Reflect.deleteProperty(globalThis, "Worker")
})

function installWorker(
  postMessage: (message: ShikiWorkerRequest, emit: (result: unknown) => void) => void,
  ready = true
): void {
  class FakeWorker {
    #message?: (event: { data: unknown }) => void

    addEventListener(event: string, handler: (event: { data: unknown }) => void): void {
      if (event === "message") {
        this.#message = handler
        if (ready) queueMicrotask(() => this.#message?.({ data: { type: "ready" } }))
      }
    }

    postMessage(message: ShikiWorkerRequest): void {
      postMessage(message, (result) => this.#message?.({ data: result }))
    }

    terminate(): void {}
    unref(): void {}
  }

  Object.defineProperty(globalThis, "Worker", {
    configurable: true,
    value: FakeWorker,
    writable: true,
  })
}

function controlledWorker() {
  const requests: { message: ShikiWorkerRequest; emit: (result: unknown) => void }[] = []
  const waiters: { count: number; resolve: () => void }[] = []
  installWorker((message, emit) => {
    requests.push({ message, emit })
    for (const waiter of waiters) if (requests.length >= waiter.count) waiter.resolve()
  })
  return Object.assign(requests, {
    waitFor(count: number): Promise<void> {
      if (requests.length >= count) return Promise.resolve()
      return new Promise((resolve) => waiters.push({ count, resolve }))
    },
  })
}

function reply(request: ReturnType<typeof controlledWorker>[number], value = request.message.code) {
  request.emit({ type: "result", id: request.message.id, value })
}

function rejection(promise: Promise<unknown>, message: string): Promise<void> {
  return promise.then(
    () => {
      throw new Error("Expected request to reject")
    },
    (error: Error) => {
      expect(error.message).toContain(message)
    }
  )
}

test("rejects and reports worker send failures", async () => {
  installWorker(() => {
    throw new Error("send failed")
  })
  const report = vi.spyOn(console, "error").mockImplementation(() => {})
  const client = new ShikiWorkerClient()

  await expect(client.highlight("const answer = 42", "typescript")).rejects.toThrow("send failed")
  expect(report).toHaveBeenCalledWith("Shiki worker failed:", expect.any(Error))
})

test("rejects and reports a worker that stops responding", async () => {
  installWorker(() => {})
  const report = vi.spyOn(console, "error").mockImplementation(() => {})
  const client = new ShikiWorkerClient({ timeout: 10 })

  await expect(client.highlight("const answer = 42", "typescript")).rejects.toThrow(
    "timed out after 10ms"
  )
  expect(report).toHaveBeenCalledWith("Shiki worker failed:", expect.any(Error))
})

test("rejects and reports highlighting errors returned by the worker", async () => {
  installWorker((message, emit) => {
    queueMicrotask(() =>
      emit({ error: "highlight failed", id: message.id, type: "result", value: message.code })
    )
  })
  const report = vi.spyOn(console, "error").mockImplementation(() => {})
  const client = new ShikiWorkerClient()

  await expect(client.highlight("const answer = 42", "typescript")).rejects.toThrow(
    "highlight failed"
  )
  expect(report).toHaveBeenCalledWith("Shiki highlighting failed:", expect.any(Error))
})

test("deduplicates equivalent Theme and bundled-name inputs without sending a full theme", async () => {
  const requests = controlledWorker()
  const client = new ShikiWorkerClient()
  try {
    const first = client.highlight("true", "typescript", { theme: defaultTheme })
    const second = client.highlight("true", "typescript", {
      theme: defaultTheme.shiki as Exclude<typeof defaultTheme.shiki, "auto" | undefined>,
    })
    await requests.waitFor(1)
    expect(requests[0]!.message.theme).toBe(defaultTheme.shiki)
    reply(requests[0]!, "highlighted")
    expect((await first).value).toBe("highlighted")
    expect((await second).value).toBe("highlighted")
    expect((await client.highlight("true", "typescript", { theme: defaultTheme })).value).toBe(
      "highlighted"
    )
    expect(requests).toHaveLength(1)
  } finally {
    client.dispose()
  }
})

test("generated palette identity distinguishes same-ID changes but ignores unrelated UI slots", async () => {
  const requests = controlledWorker()
  const client = new ShikiWorkerClient()
  const theme = terminalTheme()
  try {
    const first = client.highlight('"hello"', "typescript", { theme })
    await requests.waitFor(1)
    expect(Array.isArray(requests[0]!.message.theme)).toBe(true)
    reply(requests[0]!, "first")
    await first
    expect(
      (await client.highlight('"hello"', "typescript", { theme: { ...theme, border: "red" } }))
        .value
    ).toBe("first")
    const changed = client.highlight('"hello"', "typescript", {
      theme: { ...theme, syntaxString: "#123456" },
    })
    await requests.waitFor(2)
    reply(requests[1]!, "changed")
    expect((await changed).value).toBe("changed")
  } finally {
    client.dispose()
  }
})

test("aborting one subscriber does not cancel shared running work or another subscriber", async () => {
  const requests = controlledWorker()
  const client = new ShikiWorkerClient()
  const ac = new AbortController()
  try {
    const first = client.highlight("true", "typescript", { signal: ac.signal })
    const rejected = rejection(first, "Job aborted")
    const second = client.highlight("true", "typescript")
    await requests.waitFor(1)
    ac.abort()
    await rejected
    reply(requests[0]!, "success")
    expect((await second).value).toBe("success")
    expect((await client.highlight("true", "typescript")).value).toBe("success")
    expect(requests).toHaveLength(1)
  } finally {
    client.dispose()
  }
})

test("aborting one queued subscriber leaves the other subscribed", async () => {
  const requests = controlledWorker()
  const client = new ShikiWorkerClient()
  const ac = new AbortController()
  try {
    const first = client.highlight("true", "typescript", { signal: ac.signal })
    const rejected = rejection(first, "Job aborted")
    const second = client.highlight("true", "typescript")
    ac.abort()
    await rejected
    await requests.waitFor(1)
    reply(requests[0]!)
    expect((await second).value).toBe("true")
  } finally {
    client.dispose()
  }
})

test("drops fully cancelled queued work and rejects already-aborted callers", async () => {
  const requests = controlledWorker()
  const client = new ShikiWorkerClient()
  const ac = new AbortController()
  try {
    const pending = client.highlight("true", "typescript", { signal: ac.signal })
    const rejected = rejection(pending, "Job aborted")
    ac.abort()
    await rejected
    await expect(client.highlight("true", "typescript", { signal: ac.signal })).rejects.toThrow(
      "Job aborted"
    )
    expect(requests).toHaveLength(0)
    const retry = client.highlight("true", "typescript")
    await requests.waitFor(1)
    reply(requests[0]!)
    await retry
  } finally {
    client.dispose()
  }
})

test("a cancelled running job cannot overwrite a new request for the same key", async () => {
  const requests = controlledWorker()
  const client = new ShikiWorkerClient()
  const ac = new AbortController()
  try {
    const cancelled = client.highlight("true", "typescript", { signal: ac.signal })
    const rejected = rejection(cancelled, "Job aborted")
    await requests.waitFor(1)
    ac.abort()
    await rejected
    const retry = client.highlight("true", "typescript")
    await requests.waitFor(2)
    reply(requests[1]!, "new")
    expect((await retry).value).toBe("new")
    reply(requests[0]!, "old")
    expect((await client.highlight("true", "typescript")).value).toBe("new")
  } finally {
    client.dispose()
  }
})

test("highlighting failures are not cached and can be retried", async () => {
  const requests = controlledWorker()
  vi.spyOn(console, "error").mockImplementation(() => {})
  const client = new ShikiWorkerClient()
  try {
    const failed = client.highlight("true", "typescript")
    const rejected = rejection(failed, "highlight failed")
    await requests.waitFor(1)
    requests[0]!.emit({
      type: "result",
      id: requests[0]!.message.id,
      value: "true",
      error: "highlight failed",
    })
    await rejected
    const retry = client.highlight("true", "typescript")
    await requests.waitFor(2)
    reply(requests[1]!, "success")
    expect((await retry).value).toBe("success")
  } finally {
    client.dispose()
  }
})

test("worker send failures allow a new worker on retry", async () => {
  vi.spyOn(console, "error").mockImplementation(() => {})
  installWorker(() => {
    throw new Error("send failed")
  })
  const client = new ShikiWorkerClient()
  try {
    await expect(client.highlight("true", "typescript")).rejects.toThrow("send failed")
    installWorker((message, emit) =>
      queueMicrotask(() => emit({ type: "result", id: message.id, value: "success" }))
    )
    expect((await client.highlight("true", "typescript")).value).toBe("success")
  } finally {
    client.dispose()
  }
})

test("completed LRU cache holds exactly 100 entries, including empty results", async () => {
  const sent: string[] = []
  installWorker((message, emit) => {
    sent.push(message.code)
    queueMicrotask(() => emit({ type: "result", id: message.id, value: "" }))
  })
  const client = new ShikiWorkerClient()
  try {
    for (let i = 0; i < 100; i++) await client.highlight(String(i), "typescript")
    await client.highlight("0", "typescript") // Refresh oldest entry.
    await client.highlight("100", "typescript")
    expect(sent).toHaveLength(101)
    await client.highlight("0", "typescript")
    expect(sent).toHaveLength(101)
    expect((await client.highlight("1", "typescript")).value).toBe("")
    expect(sent).toHaveLength(102)
  } finally {
    client.dispose()
  }
})

test("dispose rejects pending subscribers and ignores late responses", async () => {
  const requests = controlledWorker()
  const client = new ShikiWorkerClient()
  const first = client.highlight("true", "typescript")
  const rejected = rejection(first, "disposed")
  await requests.waitFor(1)
  client.dispose()
  await rejected
  const retry = client.highlight("true", "typescript")
  await requests.waitFor(2)
  reply(requests[0]!, "stale")
  reply(requests[1]!, "fresh")
  expect((await retry).value).toBe("fresh")
  client.dispose()
})

test("keeps at most two worker requests in flight and schedules queued work LIFO", async () => {
  const requests = controlledWorker()
  const client = new ShikiWorkerClient()
  try {
    const pending = ["0", "1", "2", "3"].map((code) => client.highlight(code, "typescript"))
    await requests.waitFor(2)
    expect(requests.map(({ message }) => message.code)).toEqual(["2", "3"])
    reply(requests[0]!)
    pending.push(client.highlight("4", "typescript"))
    await requests.waitFor(3)
    expect(requests[2]!.message.code).toBe("4")
    reply(requests[1]!)
    await requests.waitFor(4)
    expect(requests[3]!.message.code).toBe("1")
    reply(requests[2]!)
    await requests.waitFor(5)
    expect(requests[4]!.message.code).toBe("0")
    reply(requests[3]!)
    reply(requests[4]!)
    await Promise.all(pending)
  } finally {
    client.dispose()
  }
})

test("a startup timeout can be retried with a fresh worker", async () => {
  vi.spyOn(console, "error").mockImplementation(() => {})
  installWorker(() => {}, false)
  const client = new ShikiWorkerClient({ timeout: 10 })
  try {
    await expect(client.highlight("true", "typescript")).rejects.toThrow("did not start")
    installWorker((message, emit) =>
      queueMicrotask(() => emit({ type: "result", id: message.id, value: "success" }))
    )
    expect((await client.highlight("true", "typescript")).value).toBe("success")
  } finally {
    client.dispose()
  }
})
