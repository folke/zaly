import type { AgentContextEvents, AgentEvents, TaskMeta } from "@zaly/agent"
import type { StreamEvent, ToolContext } from "@zaly/ai"
import type { ResolvedConfig } from "@zaly/config"
import type { PluginHost } from "../src/host/types.ts"
import type { AppState, CustomWidget } from "../src/types.ts"

import { createAgent, searchRegistry } from "@zaly/agent"
import { Session } from "@zaly/agent/session"
import { defineTool, justText, runTool } from "@zaly/ai"
import { defaultSettings, resolveStreamMode } from "@zaly/config"
import { Emitter } from "@zaly/shared"
import { Logger } from "@zaly/shared/logger"
import { createStore, effect, signal } from "@zaly/tui"
import { Dialog } from "@zaly/tui/services/dialog"
import { defaultTheme, themeRegistry } from "@zaly/tui/themes"
import { input } from "@zaly/tui/widgets/input"
import { text } from "@zaly/tui/widgets/text"
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { Type } from "typebox"
import { Check } from "typebox/value"
import { afterEach, describe, expect, test, vi } from "vitest"
import { Tasks } from "../../agent/src/tasks.ts"
import { taskPollTool } from "../../agent/src/tools/tasks.ts"
import { mockModel } from "../../agent/test/helpers.ts"
import { Actions } from "../../tui/src/input/actions.ts"
import { makeHarness } from "../../tui/test/terminal/harness.ts"
import { getPluginLoader } from "../src/host/loader.ts"
import { loadPlugin } from "../src/host/plugin.ts"
import { WidgetCollection } from "../src/widgets.ts"

let dirs: string[] = []
afterEach(() => {
  for (const dir of dirs) rmSync(dir, { force: true, recursive: true })
  dirs = []
})

function tmp() {
  const dir = mkdtempSync(join(tmpdir(), "zaly-plugin-"))
  dirs.push(dir)
  return dir
}

function moduleFile(source: string, name = "plugin.mjs") {
  const dir = tmp()
  mkdirSync(dir, { recursive: true })
  const path = join(dir, name)
  writeFileSync(path, source, "utf8")
  return path
}

type FakeHost = PluginHost & {
  agent: NonNullable<PluginHost["agent"]>
  renderer: NonNullable<PluginHost["renderer"]>
  $agentNotify: ReturnType<typeof vi.fn>
  $cleanup: ReturnType<typeof vi.fn>[]
  $notify: ReturnType<typeof vi.fn>
}

function host(): FakeHost {
  const cleanup: ReturnType<typeof vi.fn>[] = []
  const agentNotify = vi.fn()
  const notify = vi.fn((msg: string, opts: unknown) => ({ msg, opts }))
  const ret = {
    $agentNotify: agentNotify,
    $cleanup: cleanup,
    $notify: notify,
    config: { paths: { cwd: "/configured" } },
    events: new Emitter(),
    widgets: new WidgetCollection(),
    agent: Object.assign(
      Object.assign(new Emitter(), {
        compact: vi.fn(async () => {}),
        contextSize: 42,
        lastStop: { reason: "done" },
        messages: [{ content: "hello", role: "user" }],
        notify: agentNotify,
        send: vi.fn(),
        stop: vi.fn(),
        tasks: new Tasks(),
        usage: { input: 1, output: 2 },
        waitIdle: vi.fn(async () => ({ phase: "idle" })),
      }),
      {
        ctx: Object.assign(new Emitter(), {
          cwd: "/repo",
          model: { id: "mock/model" },
          reasoning: "medium",
          session: Object.assign(new Emitter(), { settings: {} }),
          status: { phase: "idle" },
        }),
      }
    ),
    log: { info: vi.fn() } as never,
    logger: {
      child: vi.fn(() => ({ child: vi.fn(), error: vi.fn(), info: vi.fn() })),
      error: vi.fn(),
      info: vi.fn(),
    } as never,
    model: {
      active: undefined,
      list: vi.fn(async () => [{ id: "mock/model" }]),
      load: vi.fn(async (opts) => ({ id: opts.id ?? "loaded/model" })),
      register: vi.fn(() => {
        const off = vi.fn()
        cleanup.push(off)
        return off
      }),
    } as never,
    notify,
    pick: vi.fn(async (opts) => opts.items?.[0]),
    prompt: vi.fn(async () => "answer"),
    prompts: {
      active: ["base"],
      list: vi.fn(() => [{ name: "base", text: "prompt" }]),
      register: vi.fn(() => {
        const off = vi.fn()
        cleanup.push(off)
        return off
      }),
      render: vi.fn(async () => [{ name: "base", text: "rendered" }]),
    } as never,
    renderer: {
      actions: {
        register: vi.fn(() => {
          const off = vi.fn()
          cleanup.push(off)
          return off
        }),
      },
      bind: vi.fn(() => {
        const off = vi.fn()
        cleanup.push(off)
        return off
      }),
      input: new Emitter(),
      theme: { name: "default" },
    } as never,
    themes: {
      active: { name: "default" },
      list: vi.fn(async () => [{ name: "loaded" }] as never),
      load: vi.fn(async () => ({ name: "loaded" }) as never),
      register: vi.fn(() => {
        const off = vi.fn()
        cleanup.push(off)
        return off
      }),
    } as never,
    tools: {
      active: ["read"],
      get resolved() {
        return this.active
      },
      list: vi.fn(() => ["read"]),
      load: vi.fn(async () => []),
      register: vi.fn(() => {
        const off = vi.fn()
        cleanup.push(off)
        return off
      }),
    },
  } as unknown as FakeHost
  Object.assign(ret.agent.ctx, { agent: ret.agent })
  return ret
}

describe("getPluginLoader", () => {
  // Vitest's Node module runner bypasses native resolution hooks.
  // Both runtimes are covered in isolated processes by loader.test.ts.
  const testNative = test.skipIf(!process.versions.bun)

  test("loads default function exports", async () => {
    const path = moduleFile("export default function plugin() {}")
    const loader = await getPluginLoader(path)
    expect(loader).toBeTypeOf("function")
  })

  testNative(
    "shares host roots, subpaths, registries, and reactive tracking despite plugin-local packages",
    async () => {
      const path = moduleFile(
        `
      import { signal, effect } from '@zaly/tui'
      import { themeRegistry } from '@zaly/tui/themes'
      import { input } from '@zaly/tui/widgets/input'
      import { searchRegistry } from '@zaly/agent'
      export default (capture) => capture({ signal, effect, themeRegistry, input, searchRegistry })
    `,
        "plugin.ts"
      )
      const local = join(path, "..", "node_modules/@zaly/tui")
      mkdirSync(local, { recursive: true })
      writeFileSync(
        join(local, "package.json"),
        JSON.stringify({
          name: "@zaly/tui",
          type: "module",
          exports: { ".": "./index.mjs" },
        })
      )
      writeFileSync(
        join(local, "index.mjs"),
        "throw new Error('plugin-local runtime must not load')"
      )
      const capture = vi.fn(
        (modules: {
          signal: typeof signal
          effect: typeof effect
          themeRegistry: typeof themeRegistry
          input: typeof input
          searchRegistry: typeof searchRegistry
        }) => modules
      )
      const loader = await getPluginLoader(path)
      await loader(capture as never)
      const modules = capture.mock.calls[0]![0]
      expect(modules.signal).toBe(signal)
      expect(modules.effect).toBe(effect)
      expect(modules.themeRegistry).toBe(themeRegistry)
      expect(modules.input).toBe(input)
      expect(modules.searchRegistry).toBe(searchRegistry)

      const hostSignal = signal(0)
      const pluginSignal = modules.signal(0)
      const hostValues: number[] = []
      const pluginValues: number[] = []
      const stopHost = effect(() => {
        hostValues.push(pluginSignal.get())
      })
      const stopPlugin = modules.effect(() => {
        pluginValues.push(hostSignal.get())
      })
      try {
        pluginSignal.set(1)
        hostSignal.set(2)
        expect(hostValues).toEqual([0, 1])
        expect(pluginValues).toEqual([0, 2])
        const off = modules.themeRegistry.register("plugin-shared-probe", async () => defaultTheme)
        try {
          expect(themeRegistry.has("plugin-shared-probe")).toBe(true)
        } finally {
          off()
        }
      } finally {
        stopHost()
        stopPlugin()
      }
    }
  )

  testNative.each(["commonjs", "module"])(
    "reloads the TypeScript entry and local helpers in a %s package",
    async (type) => {
      const path = moduleFile("", "plugin.ts")
      writeFileSync(join(path, "..", "package.json"), JSON.stringify({ type }))
      const capture = vi.fn()
      for (const version of [1, 2]) {
        writeFileSync(join(path, "..", "helper.ts"), `export const value: number = ${version}`)
        writeFileSync(
          path,
          `
        import { signal } from '@zaly/tui'
        import { themeRegistry } from '@zaly/tui/themes'
        import { value } from './helper.ts'
        export default (capture) => capture(${version}, value, signal, themeRegistry)
      `
        )
        const loader = await getPluginLoader(path)
        await loader(capture as never)
        expect(capture).toHaveBeenLastCalledWith(version, version, signal, themeRegistry)
      }
    }
  )

  testNative("shares host TypeBox roots and subpaths instead of plugin-local copies", async () => {
    const path = moduleFile(
      `
      import { Type } from 'typebox'
      import { Check } from 'typebox/value'
      export default (capture) => capture(Type, Check)
    `,
      "plugin.ts"
    )
    const local = join(path, "..", "node_modules/typebox")
    mkdirSync(local, { recursive: true })
    writeFileSync(
      join(local, "package.json"),
      JSON.stringify({
        name: "typebox",
        type: "module",
        exports: { ".": "./index.mjs" },
      })
    )
    writeFileSync(join(local, "index.mjs"), "throw new Error('plugin-local TypeBox must not load')")
    const capture = vi.fn()
    const loader = await getPluginLoader(path)
    await loader(capture as never)
    expect(capture).toHaveBeenCalledWith(Type, Check)
  })

  testNative.each(["@zaly/unknown", "@zaly/cli", "@zaly/tuii"])(
    "rejects unsupported host package %s even when available locally",
    async (id) => {
      const path = moduleFile(`import '${id}'; export default () => {}`, "plugin.ts")
      const local = join(path, "..", "node_modules", id)
      mkdirSync(local, { recursive: true })
      writeFileSync(join(local, "package.json"), JSON.stringify({ name: id, main: "index.cjs" }))
      writeFileSync(join(local, "index.cjs"), "module.exports = {}")
      await expect(getPluginLoader(path)).rejects.toThrow(
        `${JSON.stringify(id)} is not available as a host module to plugins`
      )
    }
  )

  testNative("adds context and preserves the cause for invalid host subpaths", async () => {
    const id = "@zaly/shared/missing-plugin-export"
    const path = moduleFile(`import '${id}'; export default () => {}`, "plugin.ts")
    const failure = await getPluginLoader(path).catch((error: unknown) => error)
    expect(failure).toBeInstanceOf(Error)
    expect((failure as Error).message).toContain(`Could not load host module ${JSON.stringify(id)}`)
    expect((failure as Error).cause).toBeInstanceOf(Error)
  })

  test("rejects modules without a default function", async () => {
    const path = moduleFile("export default { name: 'not-a-function' }")
    await expect(getPluginLoader(path)).rejects.toThrow("does not export a default function")
  })
})

describe("loadPlugin", () => {
  test("loads a plugin, exposes API helpers, and disposes cleanup handlers LIFO", async () => {
    const path = moduleFile(`
      export default function plugin(api) {
        api.agent.notify('loaded', { ok: true })
        api.ui.bind({ key: 'x', action: 'test' })
        api.ui.registerAction({ id: 'act', fn() {} })
        api.ui.notify('hello')
      }
    `)
    const h = host()

    const result = await loadPlugin(path, h)
    expect(result.ok).toBe(true)
    if (!result.ok) throw result.error

    expect(result.plugin.name).toBe("plugin")
    expect(result.plugin.running).toBe(true)
    expect(h.$agentNotify).toHaveBeenCalledWith("loaded", { ok: true })
    expect(h.$notify).toHaveBeenCalledWith("hello", { title: "Plugin plugin" })
    expect(result.plugin.api).toBe(result.plugin.api)
    expect(result.plugin.api.agent.cwd).toBe("/repo")
    expect(result.plugin.api.agent.contextSize).toBe(42)
    expect(result.plugin.api.agent.messages).toEqual([{ content: "hello", role: "user" }])
    expect(result.plugin.api.agent.usage).toEqual({ input: 1, output: 2 })
    expect(result.plugin.api.agent.status).toEqual({ phase: "idle" })
    expect(result.plugin.api.agent.lastStop).toEqual({ reason: "done" })
    expect(result.plugin.api.ui.theme).toEqual({ name: "default" })
    result.plugin.api.ui.theme = { name: "custom" } as never
    expect(h.themes.active).toEqual({ name: "custom" })
    expect(h.renderer.theme).toEqual({ name: "default" })

    await result.plugin.dispose()
    expect(result.plugin.running).toBe(false)
    expect(h.$cleanup.toReversed().every((fn) => fn.mock.calls.length === 1)).toBe(true)
    expect(() => result.plugin.api).toThrow("is not loaded")
  })

  test("MCP registrations carry the plugin entry path and unregister on disposal", async () => {
    const path = moduleFile(`export default api => {
      api.registerMcpServer("fixture", { type: "http", url: "https://example.com/mcp" })
    }`)
    const h = host()
    const unregister = vi.fn()
    h.registerMcpServer = vi.fn(() => unregister)
    const result = await loadPlugin(path, h)
    if (!result.ok) throw result.error
    expect(h.registerMcpServer).toHaveBeenCalledWith({
      config: { type: "http", url: "https://example.com/mcp" },
      id: "fixture",
      plugin: result.plugin.path,
      source: "plugin",
    })
    await result.plugin.dispose()
    expect(unregister).toHaveBeenCalledOnce()
  })

  test("health checks share a plugin group and isolate failures", async () => {
    const result = await loadPlugin(moduleFile("export default function plugin() {}"), host())
    if (!result.ok) throw result.error
    const { plugin } = result
    try {
      expect(plugin.health).toBeUndefined()
      const failure = new Error("probe failed")
      plugin.api.healthCheck(() => {
        throw failure
      })
      plugin.api.healthCheck(async (logger) => {
        await Promise.resolve()
        logger.success("probe passed")
      })
      const health = plugin.health
      expect(health?.name).toBe(`plugin:${plugin.name}`)
      const entries: unknown[][] = []
      const logger = new Logger().attach("test", (entry) => entries.push(entry.msg))
      await health?.check(logger)
      expect(entries).toEqual([[failure], ["probe passed"]])
    } finally {
      await plugin.dispose()
    }
  })

  test("registerAction infers handler arguments and unregisters on unload", async () => {
    const h = host()
    const result = await loadPlugin(moduleFile("export default function plugin() {}"), h)
    if (!result.ok) throw result.error
    try {
      result.plugin.api.ui.registerAction({
        id: "spy",
        args: { off: { type: "boolean" } },
        fn: ({ args }) => {
          const off: boolean | undefined = args?.off
          return off
        },
      })
      expect(h.$cleanup).toHaveLength(1)
    } finally {
      await result.plugin.dispose()
    }
    expect(h.$cleanup[0]).toHaveBeenCalledOnce()
  })

  test("execAction forwards structured arguments and cannot overwrite action context", async () => {
    const h = host()
    const actions = new Actions()
    Object.assign(h.renderer, { actions })
    const fn = vi.fn(() => false)
    actions.register({
      "app.view": {
        args: { view: { type: "string" }, id: { type: "string" }, source: { type: "string" } },
        fn,
      },
    })
    const result = await loadPlugin(moduleFile("export default function plugin() {}"), h)
    if (!result.ok) throw result.error
    const api = result.plugin.api.ui
    try {
      const args = { view: "compact", id: "payload-id", source: "payload-source" }
      expect(api.execAction("app.view", args)).toBe(true)
      expect(fn).toHaveBeenCalledWith(
        expect.objectContaining({
          id: "app.view",
          source: "plugin",
          args: { $: "", _: [], ...args },
        })
      )
      expect(api.execAction("app.view")).toBe(true)
      expect(fn).toHaveBeenLastCalledWith(
        expect.objectContaining({ args: undefined, source: "plugin" })
      )
      expect(api.execAction("missing")).toBe(false)
    } finally {
      await result.plugin.dispose()
    }
    expect(() => api.execAction("app.view")).toThrow("not loaded")
    expect(fn).toHaveBeenCalledTimes(2)
  })

  test("execAction returns false without a renderer and still checks plugin lifetime", async () => {
    const result = await loadPlugin(moduleFile("export default function plugin() {}"), {
      ...host(),
      renderer: undefined,
    })
    if (!result.ok) throw result.error
    const api = result.plugin.api.ui
    try {
      expect(api.execAction("app.view", { view: "compact" })).toBe(false)
    } finally {
      await result.plugin.dispose()
    }
    expect(() => api.execAction("app.view")).toThrow("not loaded")
  })

  test("action registration and key bindings return no-op disposers without a renderer", async () => {
    const result = await loadPlugin(
      moduleFile(`
        export default function plugin(api) {
          api.onDispose(api.ui.bind({ key: 'x', action: 'test' }))
          api.onDispose(api.ui.registerAction({ id: 'test', fn() {} }))
        }
      `),
      { ...host(), renderer: undefined }
    )
    if (!result.ok) throw result.error
    await expect(result.plugin.dispose()).resolves.toBeUndefined()
  })

  test("runs all cleanups LIFO and aborts even when cleanups fail", async () => {
    const result = await loadPlugin(moduleFile("export default function plugin() {}"), host())
    if (!result.ok) throw result.error
    const { plugin } = result
    const calls: string[] = []
    const syncError = new Error("sync cleanup failed")
    const asyncError = new Error("async cleanup failed")
    plugin.signal.addEventListener("abort", () => calls.push("abort"))
    plugin.cleanup(() => {
      calls.push("first")
    })
    plugin.cleanup(async () => {
      calls.push("second")
      throw asyncError
    })
    plugin.cleanup(() => {
      calls.push("third")
      throw syncError
    })

    const disposal = plugin.dispose()
    expect(plugin.dispose()).toBe(disposal)
    await expect(disposal).rejects.toMatchObject({ errors: [syncError, asyncError] })
    expect(calls).toEqual(["third", "second", "first", "abort"])
    expect(plugin.running).toBe(false)
  })

  test("preserves the load error when a cleanup also fails", async () => {
    const path = moduleFile(`
      export default function plugin(api) {
        api.ui.bind({ key: 'x', action: 'test' })
        throw new Error('plugin failed to load')
      }
    `)
    const h = host()
    const cleanupError = new Error("cleanup failed")
    h.renderer.bind = () => () => {
      throw cleanupError
    }

    const result = await loadPlugin(path, h)
    if (result.ok) throw new Error("expected plugin load failure")
    expect(result.error.message).toBe("plugin failed to load")
    expect(result.plugin.logger.error).toHaveBeenCalledWith(cleanupError)
    expect(result.plugin.signal.aborted).toBe(true)
  })

  test("returns an error result and disposes when plugin execution fails", async () => {
    const path = moduleFile("export default function plugin() { throw new Error('boom') }")
    const result = await loadPlugin(path, host())

    expect(result.ok).toBe(false)
    if (result.ok) throw new Error("expected plugin load failure")
    expect(result.error.message).toBe("boom")
    expect(result.plugin.running).toBe(false)
  })

  test("uses parent directory name for index plugins", async () => {
    const dir = tmp()
    const path = join(dir, "demo", "index.mjs")
    mkdirSync(join(dir, "demo"), { recursive: true })
    writeFileSync(path, "export default function plugin() {}", "utf8")

    const result = await loadPlugin(path, host())
    expect(result.ok).toBe(true)
    if (!result.ok) throw result.error
    expect(result.plugin.name).toBe("demo")
  })
})

describe("PluginApi", () => {
  async function loadApi() {
    const h = host()
    const result = await loadPlugin(moduleFile("export default function plugin() {}"), h)
    expect(result.ok).toBe(true)
    if (!result.ok) throw result.error
    return { api: result.plugin.api, plugin: result.plugin, pluginHost: h }
  }

  async function loadEventApi() {
    const ret = await loadApi()
    const h = ret.pluginHost
    const agent = Object.assign(new Emitter<AgentEvents>(), h.agent)
    const ctx = Object.assign(new Emitter<AgentContextEvents>(), h.agent.ctx, { agent })
    Reflect.deleteProperty(ctx, "on")
    Object.defineProperty(agent, "session", { get: () => ctx.session })
    h.agent = Object.assign(agent, { ctx }) as unknown as FakeHost["agent"]
    return { ...ret, ctx }
  }

  test.each(["existing", "during", "failed"] as const)(
    "forwards host readiness after factory completion (%s)",
    async (mode) => {
      const h = host()
      const agent = h.agent
      const path = moduleFile(`
        export default async function (api) {
          api.events.on("session:ready", (event) => api.ui.notify(event.trigger + ':' + String(event.action)))
          await api.ui.confirm("continue activation?")
          api.events.on("session:ready", () => api.ui.notify(String(api.session.ready)))
          if (${mode === "failed"}) throw new Error("activation failed")
        }
      `)
      const dialog = new Dialog(h.renderer.overlay)
      const pluginHost: PluginHost = {
        ...h,
        agent: mode === "existing" ? agent : undefined,
        dialog,
      }
      vi.spyOn(dialog, "confirm").mockImplementation(async () => {
        if (!pluginHost.agent) {
          pluginHost.agent = agent
          await pluginHost.events.emit("agent", { agent })
        }
        expect(h.$notify).not.toHaveBeenCalled()
        return true
      })
      const result = await loadPlugin(path, pluginHost)
      try {
        expect(result.ok).toBe(mode !== "failed")
        if (!result.ok) expect(result.error.message).toBe("activation failed")
        await pluginHost.events.emit("session:ready", {
          signal: new AbortController().signal,
          trigger: "reload",
        })
        expect(h.$notify.mock.calls.map(([message]) => message)).toEqual(
          mode === "failed" ? [] : ["reload:undefined", "true"]
        )
      } finally {
        await result.plugin.dispose()
      }
    }
  )

  test.each(["before", "after"] as const)(
    "pre-agent subscriptions respect disposal %s attachment",
    async (disposeAt) => {
      const h: PluginHost = { ...host(), agent: undefined }
      const agent = await createAgent({ model: mockModel([]), notify: false })
      const result = await loadPlugin(moduleFile("export default () => {}"), h)
      if (!result.ok) throw result.error
      const { plugin } = result
      const { api } = plugin
      const attached = vi.fn()
      const started = vi.fn()
      const node = vi.fn()
      try {
        expect(api.session.ready).toBe(false)
        expect(api.agent.cwd).toBe("/configured")
        expect(api.agent.messages).toEqual([])
        expect(api.tasks.list()).toEqual([])
        await expect(api.session.new({ workspace: "/configured" })).rejects.toThrow(
          "No active agent"
        )
        api.events
          .on("session:ready", attached)
          .on("agent:start", started)
          .on("session:node", (event) => {
            if (event.node.type === "custom") node(event.node.kind)
          })
        if (disposeAt === "before") await plugin.dispose()
        h.agent = agent
        await h.events.emit("agent", { agent })
        await h.events.emit("agent", { agent })
        if (disposeAt === "after") expect(api.session.ready).toBe(true)
        await h.events.emit("session:ready", {
          action: "new",
          signal: new AbortController().signal,
          trigger: "startup",
        })
        await agent.emit("start")
        await agent.session.addCustom({ kind: "attached", data: {} })
        const count = disposeAt === "after" ? 1 : 0
        expect(attached).toHaveBeenCalledTimes(count)
        if (count)
          expect(attached).toHaveBeenCalledWith(
            expect.objectContaining({ action: "new", trigger: "startup" }),
            api
          )
        expect(started).toHaveBeenCalledTimes(count)
        expect(node.mock.calls).toEqual(disposeAt === "after" ? [["attached"]] : [])
        await plugin.dispose()
        await agent.emit("start")
        await agent.session.addCustom({ kind: "disposed", data: {} })
        expect(started).toHaveBeenCalledTimes(count)
        expect(node).toHaveBeenCalledTimes(count)
      } finally {
        await plugin.dispose()
        await agent.dispose()
        await agent.session.close()
      }
    }
  )

  test.each(["on", "once", "onAny"] as const)(
    "%s accepts a caller subscription signal",
    async (method) => {
      const { api, plugin } = await loadEventApi()
      const controller = new AbortController()
      const listener = vi.fn()
      const unaffected = vi.fn()
      try {
        if (method === "onAny") api.events.onAny(listener, { signal: controller.signal })
        else api.events[method]("custom:signal", listener, { signal: controller.signal })
        api.events.on("custom:signal", unaffected)
        await api.events.emit("custom:signal")
        expect(listener).toHaveBeenCalledOnce()
        controller.abort()
        await api.events.emit("custom:signal")
        expect(listener).toHaveBeenCalledOnce()
        expect(unaffected).toHaveBeenCalledTimes(2)
      } finally {
        await plugin.dispose()
      }
    }
  )

  test.each(["on", "once", "onAny"] as const)(
    "%s skips already aborted subscriptions and retains plugin ownership",
    async (method) => {
      const receiver = await loadEventApi()
      const sender = await loadEventApi()
      const aborted = vi.fn()
      const owned = vi.fn()
      const controller = new AbortController()
      try {
        if (method === "onAny") {
          receiver.api.events.onAny(aborted, { signal: AbortSignal.abort() })
        } else {
          receiver.api.events[method]("custom:signal", aborted, { signal: AbortSignal.abort() })
        }
        await sender.api.events.emit("custom:signal")
        expect(aborted).not.toHaveBeenCalled()
        if (method === "onAny") receiver.api.events.onAny(owned, { signal: controller.signal })
        else receiver.api.events[method]("custom:signal", owned, { signal: controller.signal })
        await receiver.plugin.dispose()
        await sender.api.events.emit("custom:signal")
        expect(aborted).not.toHaveBeenCalled()
        expect(owned).not.toHaveBeenCalled()
        expect(controller.signal.aborted).toBe(false)
      } finally {
        await receiver.plugin.dispose()
        await sender.plugin.dispose()
      }
    }
  )

  test("custom events broadcast across plugins and await listener completion", async () => {
    const sender = await loadEventApi()
    const receiver = await loadEventApi()
    const data = Object.freeze({ value: 42 })
    const received = vi.fn()
    const own = vi.fn()
    let release!: () => void
    const gate = new Promise<void>((resolve) => {
      release = resolve
    })
    let completed = false
    try {
      sender.api.events.on("custom:probe:ready", own)
      receiver.api.events.on("custom:probe:ready", async (event, api) => {
        expect(event.type).toBe("custom:probe:ready")
        expect(event.data).toBe(data)
        expect(api).toBe(receiver.api)
        received()
        await gate
        completed = true
      })
      const pending = sender.api.events.emit("custom:probe:ready", data)
      expect(received).toHaveBeenCalledOnce()
      expect(own).toHaveBeenCalledOnce()
      expect(completed).toBe(false)
      release()
      await expect(pending).resolves.toBeUndefined()
      expect(completed).toBe(true)
      expect(data).toEqual({ value: 42 })
    } finally {
      release()
      await sender.plugin.dispose()
      await receiver.plugin.dispose()
    }
  })

  test("custom events support wildcard, once, and listener removal without replay", async () => {
    const sender = await loadEventApi()
    const receiver = await loadEventApi()
    const any = vi.fn()
    const once = vi.fn()
    const removed = vi.fn()
    const removedOnce = vi.fn()
    try {
      await sender.api.events.emit("custom:probe:listeners", "before subscription")
      receiver.api.events
        .onAny(any)
        .once("custom:probe:listeners", once)
        .on("custom:probe:listeners", removed)
        .once("custom:probe:listeners", removedOnce)
        .off("custom:probe:listeners", removed)
        .off("custom:probe:listeners", removedOnce)
      expect(any).not.toHaveBeenCalled()
      await sender.api.events.emit("custom:probe:listeners")
      await sender.api.events.emit("custom:probe:listeners", "payload")
      expect(any).toHaveBeenCalledTimes(2)
      expect(any.mock.calls[0]?.[0]).toEqual({ type: "custom:probe:listeners", data: {} })
      expect(any.mock.calls[1]?.[0].data).toBe("payload")
      expect(once).toHaveBeenCalledOnce()
      expect(removed).not.toHaveBeenCalled()
      expect(removedOnce).not.toHaveBeenCalled()
      receiver.api.events.offAny(any)
      await sender.api.events.emit("custom:probe:listeners", 42)
      expect(any).toHaveBeenCalledTimes(2)
    } finally {
      await sender.plugin.dispose()
      await receiver.plugin.dispose()
    }
  })

  test("custom envelopes are readonly non-abortable notifications with isolated metadata", async () => {
    const { api, plugin } = await loadEventApi()
    const hostSwitch = vi.fn()
    const data = Object.freeze({ type: "session:switch", signal: AbortSignal.abort(), abort: true })
    const received = vi.fn()
    try {
      api.events.on("session:switch", hostSwitch)
      api.events.on("custom:session:switch", (event) => {
        expect(event.data).toBe(data)
        expect(event.type).toBe("custom:session:switch")
        expect("abort" in event).toBe(false)
        expect("signal" in event).toBe(false)
        expect(Reflect.set(event, "data", {})).toBe(false)
        expect(Reflect.set(event, "type", "agent:cwd")).toBe(false)
        expect(Reflect.deleteProperty(event, "data")).toBe(false)
        expect(Reflect.defineProperty(event, "data", { value: {} })).toBe(false)
        received()
      })
      await expect(api.events.emit("session:switch" as `custom:${string}`, data)).rejects.toThrow(
        "Plugins can only emit custom: events"
      )
      await api.events.emit("custom:session:switch", data)
      expect(received).toHaveBeenCalledOnce()
      expect(hostSwitch).not.toHaveBeenCalled()
    } finally {
      await plugin.dispose()
    }
  })

  test("custom listener errors are logged without preventing other deliveries", async () => {
    const sender = await loadEventApi()
    const receiver = await loadEventApi()
    const healthy = vi.fn()
    const error = new Error("custom listener failed")
    try {
      receiver.api.events.on("custom:probe:error", () => {
        throw error
      })
      receiver.api.events.on("custom:probe:error", healthy)
      await expect(sender.api.events.emit("custom:probe:error")).resolves.toBeUndefined()
      expect(healthy).toHaveBeenCalledOnce()
      expect(receiver.plugin.logger.error).toHaveBeenCalledWith("Error in event listener:", error)
    } finally {
      await sender.plugin.dispose()
      await receiver.plugin.dispose()
    }
  })

  test("custom subscriptions are removed on disposal and exiting plugins cannot emit", async () => {
    const sender = await loadEventApi()
    const receiver = await loadEventApi()
    const received = vi.fn()
    const events = receiver.api.events
    events.onAny(received).on("custom:probe:dispose", received)
    receiver.api.onDispose(async () => {
      await expect(events.emit("custom:probe:dispose")).rejects.toThrow()
    })
    try {
      await receiver.plugin.dispose()
      await sender.api.events.emit("custom:probe:dispose")
      expect(received).not.toHaveBeenCalled()
      await expect(events.emit("custom:probe:dispose")).rejects.toThrow()
    } finally {
      await sender.plugin.dispose()
      await receiver.plugin.dispose()
    }
  })

  test.each([
    { reason: undefined, message: "Switch session aborted by plugin." },
    {
      reason: "Unsaved external edits are pending.",
      message: "Switch session aborted by plugin:\nUnsaved external edits are pending.",
    },
    {
      reason: "Operation in progress",
      message: "Switch session aborted by plugin:\nOperation in progress.",
    },
  ])("explicit aborts notify once and preserve reason $reason", async ({ reason, message }) => {
    const { api, plugin, pluginHost, ctx } = await loadEventApi()
    let abortSignal: AbortSignal | undefined
    api.events.onAny((event) => {
      if (event.type !== "session:switch") return
      abortSignal = event.signal
      event.abort(reason)
      event.abort("ignored duplicate")
      // @ts-expect-error Plugin aborts accept strings, not arbitrary objects.
      const objectAbort: (reason: object) => void = event.abort
      expect(typeof objectAbort).toBe("function")
    })
    const typed = vi.fn()
    api.events.on("session:switch", typed)
    const later = vi.fn()
    ctx.on("switch-session", later)
    const afterPlugin = vi.fn()
    ctx.onAny(afterPlugin)
    try {
      expect(await ctx.emitSerial("switch-session", { session: ctx.session })).toBe(false)
      expect(abortSignal?.aborted).toBe(true)
      expect(abortSignal?.reason).toEqual(reason ?? expect.any(DOMException))
      expect(typed).toHaveBeenCalledOnce()
      expect(later).toHaveBeenCalledOnce()
      expect(afterPlugin).not.toHaveBeenCalled()
      expect(pluginHost.$notify).toHaveBeenCalledOnce()
      expect(pluginHost.$notify).toHaveBeenCalledWith(message, { level: "warn" })
    } finally {
      await plugin.dispose()
    }
  })

  test("parallel plugin aborts notify only the first effective veto and preserve the source reason", async () => {
    const a = await loadEventApi()
    const b = await loadPlugin(moduleFile("export default () => {}"), a.pluginHost)
    if (!b.ok) throw b.error
    const outer = new AbortController()
    let sourceSignal: AbortSignal | undefined
    let sourceAbort: ((reason?: unknown) => void) | undefined
    a.ctx.on("switch-session", (_, __, ctx) => {
      sourceSignal = ctx.signal
      sourceAbort = ctx.abort
    })
    a.api.events.on("session:switch", (event) => event.abort("first veto"))
    b.plugin.api.events.on("session:switch", (event) => event.abort("second veto"))
    try {
      expect(
        await a.ctx.emit("switch-session", {
          session: a.ctx.session,
          signal: outer.signal,
        } as never)
      ).toBe(false)
      expect(a.pluginHost.$notify).toHaveBeenCalledOnce()
      expect(a.pluginHost.$notify).toHaveBeenCalledWith(
        "Switch session aborted by plugin:\nfirst veto.",
        { level: "warn" }
      )
      expect(sourceSignal?.reason).toBe("first veto")
      expect(sourceAbort).toBeDefined()
    } finally {
      await a.plugin.dispose()
      await b.plugin.dispose()
    }
  })

  test("inherited cancellation is never reported as a plugin veto", async () => {
    const { api, plugin, pluginHost, ctx } = await loadEventApi()
    let cancelHost: (reason?: unknown) => void = () => {}
    ctx.on("switch-session", (_, __, source) => {
      cancelHost = source.abort
    })
    api.events.on("session:switch", async (event) => {
      cancelHost("host cancellation")
      expect(event.signal.aborted).toBe(true)
      expect(event.signal.reason).toBe("host cancellation")
      event.abort("not a plugin veto")
    })
    const later = vi.fn()
    api.events.on("session:switch", later)
    try {
      expect(await ctx.emitSerial("switch-session", { session: ctx.session })).toBe(false)
      expect(pluginHost.$notify).not.toHaveBeenCalled()
      expect(later).not.toHaveBeenCalled()
    } finally {
      await plugin.dispose()
    }
  })

  test("exiting blocks new registrations while awaited LIFO cleanup can still use the API", async () => {
    const { api, plugin, pluginHost } = await loadApi()
    const entered = Promise.withResolvers<void>()
    const release = Promise.withResolvers<void>()
    const order: string[] = []
    const tools = api.tools
    Object.assign(pluginHost.agent.ctx.agent, { on: vi.fn() })
    const events = api.events
    api.onDispose(() => {
      order.push("first")
    })
    api.onDispose(async () => {
      order.push("second")
      entered.resolve()
      await release.promise
      api.ui.notify("cleaning up")
    })
    const closing = plugin.dispose()
    expect(plugin.exiting).toBe(true)
    expect(api.exiting).toBe(true)
    expect(plugin.dispose()).toBe(closing)
    await entered.promise
    expect(plugin.running).toBe(true)
    expect(api.signal.aborted).toBe(false)
    expect(() => api.onDispose(() => {})).toThrow(/exiting/)
    expect(() =>
      tools.register({ name: "late", params: () => Type.Object({}), call: () => "late" })
    ).toThrow(/exiting/)
    expect(() => events.on("agent:start", () => {})).toThrow(/exiting/)
    release.resolve()
    await closing
    expect(order).toEqual(["second", "first"])
    expect(pluginHost.$notify).toHaveBeenCalledWith("cleaning up", expect.anything())
    expect(api.signal.aborted).toBe(true)
    expect(plugin.running).toBe(false)
  })

  test("independent plugins can override names and unload in either order", async () => {
    const a = await loadApi()
    const b = await loadApi()
    const backendA = { search: async () => [] }
    const backendB = { search: async () => [] }
    try {
      a.api.search.register("plugin-layered-search", backendA)
      b.api.search.register("plugin-layered-search", backendB)
      await a.plugin.dispose()
      expect(searchRegistry.load("plugin-layered-search")).toBe(backendB)
      await b.plugin.dispose()
      expect(searchRegistry.has("plugin-layered-search")).toBe(false)
    } finally {
      await a.plugin.dispose()
      await b.plugin.dispose()
    }
  })

  test("assistant message notifications are detached and only message-end is mutable", async () => {
    const finish = { finishReason: "stop", type: "finish", usage: { input: 1, output: 1 } } as const
    const agent = await createAgent({
      model: mockModel([
        [{ delta: "a", type: "text-delta" }, { delta: "b", type: "text-delta" }, finish],
      ]),
      notify: false,
    })
    const h = host()
    h.agent = agent
    const first = await loadPlugin(moduleFile("export default () => {}"), h)
    const second = await loadPlugin(moduleFile("export default () => {}"), h)
    if (!first.ok) throw first.error
    if (!second.ok) throw second.error
    const order: string[] = []
    const updates: string[] = []
    first.plugin.api.events.on("agent:message-start", (event) => {
      expect(Reflect.set(event, "message", { role: "user", content: "wrong" })).toBe(false)
      expect(event.message).toEqual({ role: "assistant", content: "" })
      order.push("start")
    })
    first.plugin.api.events.on("agent:message-update", (event) => {
      expect(Reflect.set(event, "message", { role: "user", content: "wrong" })).toBe(false)
      // @ts-expect-error Message notifications do not have abort controls.
      expect(event.abort).toBeUndefined()
      const content = event.message.content
      if (Array.isArray(content) && content[0]?.type === "text") content[0].text = "local mutation"
    })
    second.plugin.api.events.on("agent:message-update", (event) => {
      updates.push(justText(event.message.content))
    })
    first.plugin.api.events.on("agent:message-end", async (event) => {
      if (event.message.role !== "assistant") return
      expect(justText(event.message.content)).toBe("ab")
      await Promise.resolve()
      event.message = { ...event.message, content: "first replacement" }
      order.push("first end")
    })
    second.plugin.api.events.on("agent:message-end", (event) => {
      expect(event.message.content).toBe("first replacement")
      event.message.content = "final replacement"
      order.push("second end")
    })
    try {
      const step = await agent.step()
      expect(updates).toEqual(["a", "ab"])
      expect(order).toEqual(["start", "first end", "second end"])
      expect(step.message?.content).toBe("final replacement")
      expect(agent.messages.at(-1)?.content).toBe("final replacement")
    } finally {
      await agent.dispose()
      await first.plugin.dispose()
      await second.plugin.dispose()
    }
  })

  test("queued custom messages reach generic message hooks and persist plugin replacements", async () => {
    const agent = await createAgent({
      model: mockModel([
        [{ finishReason: "stop", type: "finish", usage: { input: 1, output: 0 } }],
      ]),
      notify: false,
    })
    const h = host()
    h.agent = agent
    const result = await loadPlugin(moduleFile("export default () => {}"), h)
    if (!result.ok) throw result.error
    const seen: string[] = []
    result.plugin.api.events.on("agent:message-start", (event) => {
      seen.push(`start:${event.message.role}`)
      // @ts-expect-error Message notifications do not have abort controls.
      expect(event.abort).toBeUndefined()
    })
    result.plugin.api.events.on("agent:message-end", async (event) => {
      seen.push(`end:${event.message.role}`)
      // @ts-expect-error Mutable finalization is not an abortable hook.
      expect(event.abort).toBeUndefined()
      if (event.message.role !== "system") return
      expect(event.message.kind).toBe("report")
      expect(event.message.meta).toBeUndefined()
      await Promise.resolve()
      event.message = { ...event.message, content: "plugin replacement" }
    })
    try {
      agent.send({ role: "system", kind: "report", content: "queued" }, { run: false })
      expect(seen).toEqual([])
      await agent.run()
      expect(seen).toEqual(["start:system", "end:system", "start:assistant", "end:assistant"])
      expect(agent.messages[0]).toMatchObject({
        role: "system",
        kind: "report",
        content: "plugin replacement",
      })
    } finally {
      await result.plugin.dispose()
      await agent.dispose()
    }
  })

  test("run start repeats and awaited end hooks can enqueue work", async () => {
    const finish = { finishReason: "stop", type: "finish", usage: { input: 1, output: 1 } } as const
    const work = defineTool({ name: "work", params: () => Type.Object({}), call: () => "done" })
    const agent = await createAgent({
      model: mockModel([
        [
          { id: "work", name: "work", params: {}, type: "tool-call" },
          { ...finish, finishReason: "tool-calls" },
        ],
        [finish],
        [finish],
        [finish],
      ]),
      notify: false,
      tools: [work],
    })
    const h = host()
    h.agent = agent
    const loaded = await loadPlugin(moduleFile("export default () => {}"), h)
    if (!loaded.ok) throw loaded.error
    const api = loaded.plugin.api
    const events: string[] = []
    let stepFollowup = false
    let turnFollowup = false
    api.events.on("agent:start", async () => {
      await Promise.resolve()
      events.push("start")
    })
    api.events.on("agent:step-end", async () => {
      await Promise.resolve()
      if (!stepFollowup) {
        stepFollowup = true
        api.agent.send("step follow-up")
      }
    })
    api.events.on("agent:turn-end", async (event) => {
      expect(Reflect.set(event, "continue", true)).toBe(false)
      await Promise.resolve()
      if (!turnFollowup) {
        turnFollowup = true
        expect(event.continue).toBe(false)
        api.agent.notify("passive", { value: 1 })
        expect(api.agent.queued).toBe(0)
        api.agent.send("turn follow-up")
        expect(event.continue).toBe(true)
      }
    })
    api.events.on("agent:end", () => {
      events.push("stop")
    })
    try {
      api.agent.send("initial")
      await agent.run()
      expect(events).toEqual(["start", "stop"])
      expect(
        agent.messages
          .filter((message) => message.role === "user")
          .map((message) => message.content)
      ).toEqual(["initial", "step follow-up", "turn follow-up"])
      api.agent.send("next run")
      await agent.run()
      expect(events).toEqual(["start", "stop", "start", "stop"])
    } finally {
      await agent.dispose()
      await loaded.plugin.dispose()
    }
  })

  test("agent signal follows the current request without changing plugin lifetime", async () => {
    const { api, plugin, pluginHost } = await loadApi()
    let currentSignal: AbortSignal | undefined
    Object.defineProperty(pluginHost.agent.ctx.agent, "signal", {
      configurable: true,
      get: () => currentSignal,
    })
    try {
      expect(api.agent.signal).toBeUndefined()
      const first = new AbortController()
      currentSignal = first.signal
      expect(api.agent.signal).toBe(first.signal)
      first.abort("stopped")
      expect(api.agent.signal?.aborted).toBe(true)
      expect(api.agent.signal?.reason).toBe("stopped")
      expect(api.signal.aborted).toBe(false)
      const next = new AbortController()
      currentSignal = next.signal
      expect(api.agent.signal).toBe(next.signal)
      expect(api.agent.signal?.aborted).toBe(false)
      currentSignal = undefined
      expect(api.agent.signal).toBeUndefined()
      expect(api.signal.aborted).toBe(false)
    } finally {
      await plugin.dispose()
    }
  })

  test("agent API normalizes sends and delegates control methods", async () => {
    const { api, pluginHost } = await loadApi()
    const agent = pluginHost.agent.ctx.agent as any

    api.agent.send("hello", { mode: "append", run: false })
    expect(agent.send).toHaveBeenLastCalledWith(
      [{ content: "hello", role: "user", meta: { source: "plugin:plugin" } }],
      {
        mode: "append",
        run: false,
      }
    )

    api.agent.send([{ text: "part", type: "text" }])
    expect(agent.send).toHaveBeenLastCalledWith(
      [
        {
          content: [{ text: "part", type: "text" }],
          role: "user",
          meta: { source: "plugin:plugin" },
        },
      ],
      {}
    )

    const message = { content: "assistant", role: "assistant" } as const
    api.agent.send(message)
    expect(agent.send).toHaveBeenLastCalledWith(
      [{ ...message, meta: { source: "plugin:plugin" } }],
      {}
    )
    expect(message).not.toHaveProperty("meta")

    api.agent.notify("custom", { ok: true })
    expect(agent.notify).toHaveBeenCalledWith("custom", { ok: true })
    api.agent.stop({ reason: "stop" })
    expect(agent.stop).toHaveBeenCalledWith({ reason: "stop" })
    await expect(api.agent.waitIdle(100)).resolves.toEqual({ phase: "idle" })
    await expect(api.agent.compact()).resolves.toBeUndefined()
  })

  test("registered tools return cleanup and preserve structured results and metadata", async () => {
    const { api, plugin, pluginHost } = await loadApi()
    try {
      const def = {
        call: ({ query }: { query: string }) => ({ result: { query }, meta: { count: 1 } }),
        name: "structured",
        params: () => Type.Object({ query: Type.String() }),
      }
      const tool = defineTool(def)
      const unregister = api.tools.register(def)
      const off = pluginHost.$cleanup.at(-1)!
      unregister()
      unregister()
      await plugin.dispose()
      expect(off).toHaveBeenCalledOnce()
      const result = await runTool(tool, { query: "needle" }, {})
      if (result.error) throw new Error("Unexpected tool error")
      const query: string = result.result.query
      const count: number = result.meta.count
      expect(query).toBe("needle")
      expect(count).toBe(1)
      // @ts-expect-error Registered metadata keeps its inferred shape.
      expect(result.meta.missing).toBeUndefined()
    } finally {
      await plugin.dispose()
    }
  })

  test("agent API defaults custom messages to system without moving the kind into metadata", async () => {
    const { api, pluginHost } = await loadApi()
    const agent = pluginHost.agent.ctx.agent as any
    const custom = Object.freeze({
      kind: "build-report",
      content: "42 tests passed",
      meta: Object.freeze({ data: { passed: 42 }, visible: false }),
    })
    api.agent.send(custom, { run: false })
    expect(agent.send).toHaveBeenLastCalledWith(
      [{ ...custom, role: "system", meta: { ...custom.meta, source: "plugin:plugin" } }],
      { run: false }
    )
    expect(custom).not.toHaveProperty("role")
    expect(custom.meta).not.toHaveProperty("kind")
    expect(custom.meta).not.toHaveProperty("source")
  })

  test("agent API distinguishes mixed message arrays from content-part arrays", async () => {
    const { api, pluginHost } = await loadApi()
    const agent = pluginHost.agent.ctx.agent as any
    const custom = { kind: "report", content: [{ type: "text" as const, text: "report text" }] }
    const user = { role: "user" as const, kind: "user-report", content: "user text" }
    const assistant = {
      role: "assistant" as const,
      kind: "assistant-report",
      content: "assistant text",
      meta: { source: "agent:report" as const },
    }
    api.agent.send([custom, user, assistant])
    expect(agent.send).toHaveBeenLastCalledWith(
      [
        { ...custom, role: "system", meta: { source: "plugin:plugin" } },
        { ...user, meta: { source: "plugin:plugin" } },
        assistant,
      ],
      {}
    )
    const parts = [
      { type: "text" as const, text: "ordinary content" },
      { type: "meta" as const, tag: "note", content: "context" },
    ]
    api.agent.send(parts)
    expect(agent.send).toHaveBeenLastCalledWith(
      [{ role: "user", content: parts, meta: { source: "plugin:plugin" } }],
      {}
    )
    api.agent.send([{ kind: "only-custom", content: "system context" }])
    expect(agent.send).toHaveBeenLastCalledWith(
      [
        {
          role: "system",
          kind: "only-custom",
          content: "system context",
          meta: { source: "plugin:plugin" },
        },
      ],
      {}
    )
  })

  test("agent sends preserve existing provenance and do not mutate caller-owned metadata", async () => {
    const { api, pluginHost } = await loadApi()
    const agent = pluginHost.agent.ctx.agent as any
    const authored = Object.freeze({
      role: "user" as const,
      content: "authored",
      meta: Object.freeze({ visible: false, custom: "kept" }),
    })
    const forwarded = Object.freeze({
      role: "assistant" as const,
      content: "forwarded",
      meta: Object.freeze({ source: "composer:files" as const, custom: "kept" }),
    })
    api.agent.send([authored, forwarded])
    expect(agent.send).toHaveBeenCalledWith(
      [
        { ...authored, meta: { visible: false, custom: "kept", source: "plugin:plugin" } },
        { ...forwarded, meta: { source: "composer:files", custom: "kept" } },
      ],
      {}
    )
    expect(authored.meta).toEqual({ visible: false, custom: "kept" })
    expect(forwarded.meta).toEqual({ source: "composer:files", custom: "kept" })
  })

  test("model, prompt, tool, and ui APIs delegate and register cleanup", async () => {
    const { api, plugin, pluginHost } = await loadApi()

    expect(api.agent.model).toBeUndefined()
    api.agent.model = { id: "active/model" } as never
    expect(api.agent.model).toEqual({ id: "active/model" })
    expect(pluginHost.model.active).toEqual({ id: "active/model" })
    await expect(api.models.list({})).resolves.toEqual([{ id: "mock/model" }])
    await expect(api.models.load({ id: "loaded/model" })).resolves.toEqual({ id: "loaded/model" })
    api.models.register({ id: "provider", name: "Provider", models: [] } as never)

    expect(api.prompts.active).toEqual(["base"])
    api.prompts.active = ["custom"]
    expect(pluginHost.prompts.active).toEqual(["custom"])
    await expect(api.prompts.render(["custom"])).resolves.toEqual([
      { name: "base", text: "rendered" },
    ])
    expect(api.prompts.list()).toEqual([{ name: "base", text: "prompt" }])
    api.prompts.register({ name: "p", text: "prompt" })

    expect(api.agent.tools).toEqual(["read"])
    api.agent.tools = ["bash"] as never
    expect(api.agent.tools).toEqual(["bash"])
    expect(pluginHost.tools.active).toEqual(["bash"])
    await expect(api.tools.load(["bash"] as never)).resolves.toEqual([])
    expect(api.tools.list()).toEqual(["read"])
    const registerTool = vi.spyOn(pluginHost.tools, "register")
    const unregisterTool = api.tools.register({
      call: () => "ok",
      desc: "test tool",
      name: "test",
      params: () => Type.Object({}),
    })
    expect(registerTool).toHaveBeenCalledWith(expect.objectContaining({ name: "test" }))
    unregisterTool()
    expect(pluginHost.$cleanup.at(-1)).toHaveBeenCalledOnce()

    await expect(api.ui.pick({ items: [{ text: "one" }] })).resolves.toEqual({ text: "one" })
    const loadTheme = vi.spyOn(pluginHost.themes, "load")
    const listThemes = vi.spyOn(pluginHost.themes, "list")
    await expect(api.ui.themes.load("loaded")).resolves.toEqual({ name: "loaded" })
    expect(loadTheme).toHaveBeenCalledWith("loaded")
    await expect(api.ui.themes.list()).resolves.toEqual([{ name: "loaded" }])
    expect(listThemes).toHaveBeenCalledOnce()
    api.ui.themes.register({ ...defaultTheme, id: "plugin-theme" } as never)
    expect(api.log).toBe(plugin.logger)
    expect(api.signal.aborted).toBe(false)

    await plugin.dispose()
    expect(pluginHost.$cleanup.every((fn) => fn.mock.calls.length === 1)).toBe(true)
  })

  test("plugin unload closes only overlays that are still open", async () => {
    const { api, plugin, pluginHost } = await loadApi()
    const h = await makeHarness()
    pluginHost.dialog = new Dialog(h.renderer.overlay)
    try {
      const first = api.ui.overlay(() => text("first"), { removeOnClose: false })!
      const second = api.ui.overlay({ render: () => "second" })!
      await h.flush()
      expect(h.renderer.overlay.active).toEqual([first, second])

      const closeFirst = vi.spyOn(first, "close")
      first.close()
      expect(first.mounted).toBe(false)
      expect(h.renderer.overlay.active).toEqual([second])

      await plugin.dispose()
      expect(closeFirst).toHaveBeenCalledOnce()
      expect(second.mounted).toBe(false)
      expect(h.renderer.overlay.active).toHaveLength(0)
    } finally {
      await plugin.dispose()
      h.dispose()
    }
  })

  test("routes terminal focus reports to plugin events until unload", async () => {
    const { api, plugin, pluginHost } = await loadApi()
    const h = await makeHarness()
    try {
      pluginHost.renderer = h.renderer
      const seen: string[] = []
      api.events
        .on("terminal:blur", (event) => {
          seen.push(event.type)
        })
        .on("terminal:focus", (event) => {
          seen.push(event.type)
        })
      expect(seen).toEqual([])

      await h.renderer.input.emit("terminal-focus", { gained: false })
      await h.renderer.input.emit("terminal-focus", { gained: true })
      expect(seen).toEqual(["terminal:blur", "terminal:focus"])

      await plugin.dispose()
      await h.renderer.input.emit("terminal-focus", { gained: false })
      expect(seen).toEqual(["terminal:blur", "terminal:focus"])
    } finally {
      await plugin.dispose()
      h.dispose()
    }
  })

  test("terminal methods delegate to the renderer and do nothing without one", async () => {
    const { api, plugin, pluginHost } = await loadApi()
    const h = await makeHarness()
    try {
      const terminal = api.ui.terminal
      expect(api.ui.terminal).toBe(terminal)
      pluginHost.renderer = h.renderer
      const setTitle = vi.spyOn(h.renderer.terminal, "setTitle")
      const notify = vi.spyOn(h.renderer.terminal, "notify")
      terminal.setTitle("Zaly · review")
      terminal.notify("Review complete")
      expect(setTitle).toHaveBeenCalledWith("Zaly · review")
      expect(notify).toHaveBeenCalledWith("Review complete")
      expect(pluginHost.$notify).not.toHaveBeenCalled()

      const headlessHost: PluginHost = pluginHost
      headlessHost.renderer = undefined
      terminal.setTitle("Headless")
      terminal.notify("Ignored")
      expect(setTitle).toHaveBeenCalledTimes(1)
      expect(notify).toHaveBeenCalledTimes(1)
    } finally {
      await plugin.dispose()
      h.dispose()
    }
  })

  test("dialog methods return undefined without a dialog service", async () => {
    const { api, plugin } = await loadApi()
    try {
      const factory = vi.fn(() => text("not mounted"))
      expect(api.ui.overlay(factory)).toBeUndefined()
      expect(factory).not.toHaveBeenCalled()
      await expect(api.ui.input("Name?")).resolves.toBeUndefined()
      await expect(api.ui.confirm("Continue?")).resolves.toBeUndefined()
    } finally {
      await plugin.dispose()
    }
  })

  test("widget registration delegates to the host and is cleaned up on unload", async () => {
    const { api, plugin, pluginHost } = await loadApi()
    const value = { type: "footer", kind: "probe", render: () => "probe" } satisfies CustomWidget
    const remove = api.ui.registerWidget(value)
    expect(pluginHost.widgets.get("footer", { kind: "probe" })).toBe(value)
    remove()
    remove()
    expect(pluginHost.widgets.list("footer")).toEqual([])
    api.ui.registerWidget(value)
    await plugin.dispose()
    expect(pluginHost.widgets.list("footer")).toEqual([])
    expect(() => api.ui.registerWidget(value)).toThrow("not loaded")
  })

  test("search API registers a backend and removes it on unload", async () => {
    const { api, plugin } = await loadApi()
    const backend = { search: async () => [] }
    const original = searchRegistry.load("brave")
    const search = api.search
    try {
      search.register("plugin-test-search", backend)
      expect(searchRegistry.load("plugin-test-search")).toBe(backend)
      search.register("plugin-test-search", backend)
      search.register("brave", backend)
      expect(searchRegistry.load("brave")).toBe(backend)
      expect(() => search.register("auto", backend)).toThrow(/Invalid search backend name/)
    } finally {
      await plugin.dispose()
    }
    expect(searchRegistry.has("plugin-test-search")).toBe(false)
    expect(searchRegistry.load("brave")).toBe(original)
    expect(() => search.register("plugin-test-search", backend)).toThrow(/not loaded/)
  })

  test("prompt rendering returns empty when no model is active", async () => {
    const { api, pluginHost } = await loadApi()
    pluginHost.model.active = undefined
    await expect(api.prompts.render()).resolves.toEqual([])
  })

  test("event declarations drive readonly notifications, transformations, and wildcard metadata", async () => {
    const h = host()
    const source = Object.assign(new Emitter<AgentEvents>(), h.agent)
    h.agent = Object.assign(source, {
      ctx: Object.assign(h.agent.ctx, { agent: source }),
    }) as unknown as FakeHost["agent"]
    const result = await loadPlugin(moduleFile("export default () => {}"), h)
    if (!result.ok) throw result.error
    const api = result.plugin.api
    const statuses: string[] = []
    const starts = vi.fn()
    api.events.onAny((event) => {
      if (event.type !== "agent:status") return
      expect(Reflect.set(event, "status", "idle")).toBe(false)
      expect(Reflect.deleteProperty(event, "status")).toBe(false)
      expect(Reflect.defineProperty(event, "status", { value: "idle" })).toBe(false)
      expect(Object.keys(event)).toEqual(expect.arrayContaining(["type", "status"]))
    })
    api.events.on("agent:status", (event) => {
      expect(() => {
        // @ts-expect-error Notification payload properties are readonly.
        event.status = "paused"
      }).toThrow(TypeError)
      expect(() => {
        // @ts-expect-error Event metadata is always readonly.
        event.type = "agent:status"
      }).toThrow(TypeError)
      // @ts-expect-error Non-abortable notifications have no cancellation controls.
      expect(event.abort).toBeUndefined()
      statuses.push(event.status)
    })
    api.events.on("agent:start", (event) => {
      starts()
      expect({ ...event }).toEqual({ type: "agent:start" })
    })
    try {
      await source.emitSerial("status", { status: "streaming" })
      await source.emit("start")
      expect(statuses).toEqual(["streaming"])
      expect(starts).toHaveBeenCalledOnce()
    } finally {
      await result.plugin.dispose()
    }
  })

  test("internal context hooks run before typed plugin hooks and plugin wildcards", async () => {
    const agent = await createAgent({ model: mockModel([]), notify: false })
    const h = host()
    h.agent = agent
    const result = await loadPlugin(moduleFile("export default () => {}"), h)
    if (!result.ok) throw result.error
    const api = result.plugin.api
    const messages = [{ role: "user" as const, content: "replaced" }]
    const context = {
      prompt: ["original"],
      tools: [],
      messages: [],
      signal: new AbortController().signal,
    }
    const seen: string[] = []
    api.events.onAny((event) => {
      if (event.type !== "agent:context") return
      expect(event.prompt).toEqual(["replaced"])
      event.prompt = ["wildcard"]
      seen.push("plugin:any")
    })
    api.events.on("agent:context", async (event) => {
      expect(event.prompt).toEqual(["internal"])
      seen.push("plugin:first")
      await Promise.resolve()
      event.messages = messages
      event.prompt = ["replaced"]
    })
    api.events.on("agent:context", (event) => {
      expect(event.messages).toBe(messages)
      expect(event.prompt).toEqual(["replaced"])
      seen.push("plugin:second")
    })
    agent.on("context", async (event) => {
      await Promise.resolve()
      expect(event.prompt).toEqual(["original"])
      event.prompt = ["internal"]
      seen.push(event.type)
    })
    try {
      await agent.emitSerial("context", context)
      expect(context.messages).toBe(messages)
      expect(context.prompt).toEqual(["wildcard"])
      expect(seen).toEqual(["context", "plugin:first", "plugin:second", "plugin:any"])
    } finally {
      await result.plugin.dispose()
      await agent.dispose()
    }
  })

  test.each(["mutate", "abort", "throw", "invalid", "unchanged"] as const)(
    "tool-call hooks support %s before persistence and execution",
    async (mode) => {
      const execute = vi.fn((args) => args)
      const preflight = vi.fn()
      const tool = defineTool({
        name: "search",
        params: () =>
          Type.Object({
            query: Type.String(),
            limit: Type.Optional(Type.Integer({ default: 10 })),
          }),
        preflight,
        call: execute,
      })
      const agent = await createAgent({
        model: mockModel([
          [
            { type: "tool-call", id: "c1", name: "search", params: { query: "x" } },
            { type: "finish", finishReason: "tool-calls", usage: { input: 1, output: 1 } },
          ],
          [
            { type: "text-delta", delta: "done" },
            { type: "finish", finishReason: "stop", usage: { input: 1, output: 1 } },
          ],
        ]),
        notify: false,
        tools: [tool],
      })
      const h = host()
      h.agent = agent
      const result = await loadPlugin(moduleFile("export default () => {}"), h)
      if (!result.ok) throw result.error
      const seen: string[] = []
      result.plugin.api.events.on("agent:tool-call", async (event) => {
        expect(event.params).toEqual({ query: "x", limit: 10 })
        expect(event.id).toBe("c1")
        expect(event.name).toBe("search")
        expect(() => {
          // @ts-expect-error Event metadata is always readonly.
          event.type = "agent:context"
        }).toThrow(TypeError)
        expect(() => Object.defineProperty(event, "abort", { value: () => {} })).toThrow(TypeError)
        expect(Reflect.deleteProperty(event, "signal")).toBe(false)
        await Promise.resolve()
        seen.push("hook")
        if (mode === "mutate") event.params = { query: "changed", limit: "5" }
        if (mode === "invalid") event.params = { limit: "bad" }
        if (mode === "abort") event.abort("blocked")
        if (mode === "throw") throw new Error("policy failed")
        if (mode === "unchanged") event.params = { query: "x", limit: 10 }
      })
      result.plugin.api.events.onAny((event) => {
        if (event.type === "agent:tool-call") seen.push("wildcard")
      })
      agent.session.on("node", ({ node }) => {
        if (
          node.type !== "message" ||
          node.message.role !== "assistant" ||
          typeof node.message.content === "string"
        )
          return
        const call = node.message.content.find((part) => part.type === "tool-call")
        if (!call) return
        seen.push("persist")
        if (mode === "mutate") {
          expect(call.params).toEqual({ query: "changed", limit: 5 })
          expect(call.originalParams).toEqual({ query: "x" })
        } else {
          expect(call.params).toEqual({ query: "x" })
          expect(call.originalParams).toBeUndefined()
        }
        if (mode === "abort") expect(call.aborted).toBe("blocked")
        if (mode === "throw") expect(call.aborted).toContain("policy failed")
        if (mode === "invalid") expect(call.aborted).toContain("Invalid tool-call hook arguments")
      })
      try {
        agent.send({ role: "user", content: "go" })
        await agent.waitIdle()
        expect(seen).toEqual(
          mode === "abort" || mode === "throw"
            ? ["hook", "persist"]
            : ["hook", "wildcard", "persist"]
        )
        if (mode === "mutate" || mode === "unchanged") {
          expect(execute).toHaveBeenCalledOnce()
          expect(preflight).toHaveBeenCalledOnce()
          expect(execute.mock.calls[0]?.[0]).toEqual(
            mode === "mutate" ? { query: "changed", limit: 5 } : { query: "x", limit: 10 }
          )
        } else {
          expect(execute).not.toHaveBeenCalled()
          expect(preflight).not.toHaveBeenCalled()
        }
      } finally {
        await result.plugin.dispose()
        await agent.dispose()
      }
    }
  )

  test.each([
    "sync",
    "background",
    "error",
    "blocked",
    "invalid",
    "preflight",
    "observer",
  ] as const)("task lifecycle notifications reflect actual %s execution", async (mode) => {
    const finish = Promise.withResolvers<void>()
    const order: string[] = []
    const tool = defineTool({
      name: "lifecycle",
      params: () => Type.Object({ value: Type.String() }),
      preflight: () => {
        if (mode === "preflight") throw new Error("denied")
      },
      call: async (_args, ctx) => {
        order.push("execute")
        ctx.update?.({ meta: { phase: "working" } })
        if (mode === "background") await finish.promise
        if (mode === "error") throw new Error("failed")
        return { content: "done", meta: { phase: "done" } }
      },
    })
    const agent = await createAgent({
      model: mockModel([
        [
          {
            type: "tool-call",
            id: "c1",
            name: "lifecycle",
            params: mode === "invalid" ? {} : { value: "ok" },
          },
          { type: "finish", finishReason: "tool-calls", usage: { input: 1, output: 1 } },
        ],
      ]),
      notify: false,
      tools: [tool],
    })
    agent.tasks.graceMs = 1
    const h = host()
    h.agent = agent
    const loaded = await loadPlugin(moduleFile("export default () => {}"), h)
    if (!loaded.ok) throw loaded.error
    const api = loaded.plugin.api
    if (mode === "blocked") api.events.on("agent:tool-call", (event) => event.abort("blocked"))
    api.events.on("agent:task-start", (event) => {
      expect(event.task.status).toBe("running")
      expect(event.task.callId).toBe("c1")
      expect(api.tasks.get(event.task.id)?.status).toBe("running")
      expect(Reflect.set(event, "task", event.task)).toBe(false)
      // @ts-expect-error Lifecycle events are not abortable.
      expect(event.abort).toBeUndefined()
      order.push("start")
      if (mode === "observer") throw new Error("observer failed")
    })
    api.events.on("agent:task-update", (event) => {
      expect(event.task.result).toMatchObject({ meta: { phase: "working" }, partial: true })
      order.push("update")
    })
    api.events.on("agent:task-end", (event) => {
      expect(event.task.status).toBe("done")
      expect(event.task.result.partial).toBe(false)
      expect(event.task.result.isError).toBe(mode === "error")
      order.push("done")
    })
    api.events.on("agent:tool-result", () => {
      order.push("result")
    })
    try {
      await agent.step()
      if (mode === "background") {
        expect(order).toEqual(["start", "execute", "update", "result"])
        finish.resolve()
        await agent.tasks.killAll()
        await Promise.resolve()
        // Completion delivery runs the result hook again after actual settlement.
        expect(order).toEqual(["start", "execute", "update", "result", "done", "result"])
      } else if (mode === "blocked" || mode === "invalid" || mode === "preflight") {
        expect(order).toEqual(["result"])
      } else {
        expect(order).toEqual(["start", "execute", "update", "done", "result"])
      }
    } finally {
      finish.resolve()
      await agent.dispose()
      await loaded.plugin.dispose()
    }
  })

  test("cancellation from agent:task-start preserves its reason and does not execute the tool", async () => {
    const execute = vi.fn(() => "must not run")
    const tool = defineTool({ name: "cancelled", params: () => Type.Object({}), call: execute })
    const agent = await createAgent({
      model: mockModel([
        [
          { type: "tool-call", id: "c1", name: "cancelled", params: {} },
          { type: "finish", finishReason: "tool-calls", usage: { input: 1, output: 1 } },
        ],
      ]),
      notify: false,
      tools: [tool],
    })
    const h = host()
    h.agent = agent
    const loaded = await loadPlugin(moduleFile("export default () => {}"), h)
    if (!loaded.ok) throw loaded.error
    loaded.plugin.api.events.on("agent:task-start", (event) => {
      loaded.plugin.api.tasks.abort(event.task.id, "blocked by plugin")
    })
    try {
      await agent.step()
      expect(execute).not.toHaveBeenCalled()
      const task = loaded.plugin.api.tasks.list()[0]
      if (task.status !== "done") throw new Error("Expected cancelled task")
      expect(task.result.error).toMatchObject({
        code: "TASK_ABORTED",
        message: "blocked by plugin",
      })
    } finally {
      await agent.dispose()
      await loaded.plugin.dispose()
    }
  })

  test("queued tasks can be cancelled through the API without starting execution", async () => {
    const finish = Promise.withResolvers<void>()
    const executeQueued = vi.fn(() => "must not run")
    const first = defineTool({
      name: "first",
      params: () => Type.Object({}),
      call: async () => {
        await finish.promise
        return "done"
      },
    })
    const queued = defineTool({
      name: "queued",
      params: () => Type.Object({}),
      call: executeQueued,
    })
    const agent = await createAgent({
      model: mockModel([
        [
          { type: "tool-call", id: "first-call", name: "first", params: {} },
          { type: "tool-call", id: "queued-call", name: "queued", params: {} },
          { type: "finish", finishReason: "tool-calls", usage: { input: 1, output: 1 } },
        ],
      ]),
      notify: false,
      tools: [first, queued],
    })
    agent.tasks.graceMs = 1
    const h = host()
    h.agent = agent
    const loaded = await loadPlugin(moduleFile("export default () => {}"), h)
    if (!loaded.ok) throw loaded.error
    const api = loaded.plugin.api
    const events: string[] = []
    api.events.on("agent:task-start", (event) => {
      events.push(`start:${event.task.type}`)
    })
    api.events.on("agent:task-end", (event) => {
      events.push(`done:${event.task.type}`)
    })
    try {
      await agent.step()
      const task = api.tasks.list().find((entry) => entry.type === "queued")!
      expect(task.status).toBe("pending")
      api.tasks.abort(task.id, "no longer needed")
      const cancelled = api.tasks.get(task.id)
      if (cancelled?.status !== "done") throw new Error("Expected cancelled task")
      expect(cancelled.result.error?.message).toBe("no longer needed")
      expect(events).toEqual(["start:first", "done:queued"])
      finish.resolve()
      await agent.tasks.killAll()
      expect(executeQueued).not.toHaveBeenCalled()
    } finally {
      finish.resolve()
      await agent.dispose()
      await loaded.plugin.dispose()
    }
  })

  test("tasks API observes detached snapshots without consuming results and supports cancellation", async () => {
    const finish = Promise.withResolvers<void>()
    let update: ToolContext["update"]
    let executionSignal: AbortSignal | undefined
    let polls = 0
    const tool = defineTool({
      name: "managed",
      params: () => Type.Object({}),
      call: async (_args, ctx) => {
        update = ctx.update
        executionSignal = ctx.signal
        ctx.onPoll?.(() => `delivery ${++polls}`)
        ctx.update?.({ content: "live", meta: { progress: 1 } })
        await finish.promise
        return "done"
      },
    })
    const agent = await createAgent({
      model: mockModel([
        [
          { type: "tool-call", id: "c1", name: "managed", params: {} },
          { type: "finish", finishReason: "tool-calls", usage: { input: 1, output: 1 } },
        ],
      ]),
      notify: false,
      tools: [tool],
    })
    agent.tasks.graceMs = 1
    const h = host()
    h.agent = agent
    const loaded = await loadPlugin(moduleFile("export default () => {}"), h)
    if (!loaded.ok) throw loaded.error
    const api = loaded.plugin.api
    try {
      await agent.step()
      const [task] = api.tasks.list()
      expect(task).toBeDefined()
      expect(polls).toBe(1)
      update?.({ content: "new live", meta: { progress: 2 } })
      const snapshot = api.tasks.get(task!.id)
      if (snapshot?.status !== "running" || !snapshot.result?.meta)
        throw new Error("Expected running snapshot")
      Reflect.set(snapshot.result.meta, "progress", 999)
      const original = api.tasks.get(task!.id)
      if (original?.status !== "running") throw new Error("Expected running task")
      expect(original.result?.meta).toEqual({ progress: 2 })
      expect(original.hasNewResult).toBe(true)
      expect(polls).toBe(1)
      expect(api.tasks.get("missing")).toBeUndefined()
      api.tasks.abort(task!.id, "cancelled by plugin")
      expect(executionSignal?.aborted).toBe(true)
      expect(executionSignal?.reason.message).toBe("cancelled by plugin")
      finish.resolve()
      await agent.tasks.killAll()
      expect(api.tasks.get(task!.id)?.status).toBe("done")
      expect(api.tasks.list()).toHaveLength(1)
      expect(Object.keys(api.tasks)).not.toContain("done")
      expect(Reflect.has(api.tasks, "reset")).toBe(false)
      await loaded.plugin.dispose()
      expect(() => api.tasks.list()).toThrow("not loaded")
    } finally {
      finish.resolve()
      await agent.dispose()
      await loaded.plugin.dispose()
    }
  })

  test("tool-result hooks cover initial responses, task_poll, and background completion once per delivery", async () => {
    const finish = Promise.withResolvers<void>()
    const completionEntered = Promise.withResolvers<void>()
    const releaseCompletion = Promise.withResolvers<void>()
    let update: ToolContext["update"]
    const tool = defineTool({
      name: "origin",
      params: () => Type.Object({}),
      call: async (_args, ctx) => {
        update = ctx.update
        ctx.update?.("first")
        await finish.promise
        return "canonical final"
      },
    })
    const scripts: StreamEvent[][] = [
      [
        { type: "tool-call", id: "origin-call", name: "origin", params: {} },
        { type: "finish", finishReason: "tool-calls", usage: { input: 1, output: 1 } },
      ],
    ]
    const agent = await createAgent({
      model: mockModel(scripts),
      notify: false,
      tools: [tool, taskPollTool],
    })
    agent.tasks.graceMs = 1
    const h = host()
    h.agent = agent
    const loaded = await loadPlugin(moduleFile("export default () => {}"), h)
    if (!loaded.ok) throw loaded.error
    const api = loaded.plugin.api
    const deliveries: { id: string; taskId?: string; partial?: boolean; requester?: string }[] = []
    api.events.on("agent:tool-result", async (event) => {
      deliveries.push({
        id: event.call.id,
        partial: event.result.partial,
        requester: event.requester?.id,
        taskId: event.call.taskId,
      })
      expect(event.call.name).toBe("origin")
      if (!event.result.partial) {
        completionEntered.resolve()
        await releaseCompletion.promise
      }
      event.result.content = `transformed ${deliveries.length}`
    })
    try {
      await agent.step()
      const task = api.tasks.list().find((entry) => entry.type === "origin")!
      update?.("second")
      scripts.push([
        { type: "tool-call", id: "poll-call", name: "task_poll", params: { id: task.id } },
        { type: "finish", finishReason: "tool-calls", usage: { input: 1, output: 1 } },
      ])
      await agent.step()
      expect(deliveries).toEqual([
        { id: "origin-call", partial: true, requester: undefined, taskId: task.id },
        { id: "origin-call", partial: true, requester: "poll-call", taskId: task.id },
      ])
      expect(agent.tasks.hasNewResult(task.id)).toBe(false)
      const responses = agent.session.messages.filter((entry) => entry.role === "tool")
      const pollResponse = responses[1]?.content[0]
      expect(pollResponse).toMatchObject({
        content: "transformed 2",
        id: "poll-call",
        name: "task_poll",
        partial: false,
      })
      finish.resolve()
      await completionEntered.promise
      expect(agent.queued).toBe(0)
      scripts.push([{ type: "finish", finishReason: "stop", usage: { input: 1, output: 1 } }])
      const step = agent.step()
      releaseCompletion.resolve()
      await step
      expect(deliveries).toHaveLength(3)
      expect(deliveries[2]).toMatchObject({ id: "origin-call", partial: false, taskId: task.id })
      const message = agent.session.messages.find((entry) => entry.kind === "task")
      expect(justText(message!.content)).toBe("transformed 3")
      const canonical = api.tasks.get(task.id)
      if (canonical?.status !== "done") throw new Error("Expected completion")
      expect(canonical.result.content).toBe("canonical final")
    } finally {
      finish.resolve()
      releaseCompletion.resolve()
      await agent.dispose()
      await loaded.plugin.dispose()
    }
  })

  test("synthetic calls skip tool-call interception but their packaged results are transformable", async () => {
    const tool = defineTool({ name: "synthetic", params: () => Type.Object({}), call: () => "raw" })
    const agent = await createAgent({ model: mockModel([]), notify: false, tools: [tool] })
    const h = host()
    h.agent = agent
    const loaded = await loadPlugin(moduleFile("export default () => {}"), h)
    if (!loaded.ok) throw loaded.error
    const calls = vi.fn()
    const results = vi.fn()
    loaded.plugin.api.events.on("agent:tool-call", calls)
    loaded.plugin.api.events.on("agent:tool-result", (event) => {
      results()
      expect(event.call.name).toBe("synthetic")
      event.result.content = "transformed"
    })
    try {
      const output = await agent.useTool("synthetic", {}, "manual request")
      expect(calls).not.toHaveBeenCalled()
      expect(results).toHaveBeenCalledOnce()
      expect(output.result.content).toBe("transformed")
      expect(output.messages[2].content[0]).toMatchObject({
        content: "transformed",
        taskId: output.call.taskId,
      })
      expect(loaded.plugin.api.tasks.list()).toEqual([])
    } finally {
      await agent.dispose()
      await loaded.plugin.dispose()
    }
  })

  test.each(["mutate", "replace", "error", "blocked", "background"] as const)(
    "tool-result hooks modify %s results before notification and persistence",
    async (mode) => {
      let finish!: () => void
      const done = new Promise<void>((resolve) => {
        finish = resolve
      })
      const tool = defineTool({
        name: "output",
        params: () => Type.Object({}),
        call: async (_args, ctx) => {
          if (mode === "error") throw new Error("failed")
          if (mode === "background") {
            ctx.update?.({ content: "partial" })
            await done
          }
          return "original"
        },
      })
      const agent = await createAgent({
        model: mockModel([
          [
            { type: "tool-call", id: "c1", name: "output", params: {} },
            { type: "finish", finishReason: "tool-calls", usage: { input: 1, output: 1 } },
          ],
        ]),
        notify: false,
        tools: [tool],
      })
      agent.tasks.graceMs = 1
      const h = host()
      h.agent = agent
      const loaded = await loadPlugin(moduleFile("export default () => {}"), h)
      if (!loaded.ok) throw loaded.error
      const order: string[] = []
      if (mode === "blocked")
        loaded.plugin.api.events.on("agent:tool-call", (event) => event.abort("blocked"))
      agent.on("tool-result-before", () => {
        order.push("before")
      })
      loaded.plugin.api.events.on("agent:tool-result", async (event) => {
        expect(event.call.id).toBe("c1")
        expect(event.call.name).toBe("output")
        expect(event.call.params).toEqual({})
        if (mode === "blocked") expect(event.call.aborted).toBe("blocked")
        // @ts-expect-error Result hooks are not abortable.
        expect(event.abort).toBeUndefined()
        // @ts-expect-error Result hooks have no cancellation signal.
        expect(event.signal).toBeUndefined()
        if (mode === "error" || mode === "blocked") expect(event.result.isError).toBe(true)
        if (mode === "background" && event.result.partial)
          expect((event.result.meta as TaskMeta | undefined)?.task?.status).toBe("running")
        await Promise.resolve()
        if (mode === "mutate") {
          event.result.content = "modified"
          event.result.isError = false
          event.result.meta = { changed: true }
        } else {
          event.result = { content: "modified", isError: false, meta: { changed: true } }
        }
        order.push("hook")
      })
      loaded.plugin.api.events.onAny((event) => {
        if (event.type !== "agent:tool-result") return
        expect(event.result.content).toBe("modified")
        order.push("wildcard")
      })
      agent.on("tool-result", ({ result }) => {
        expect(result).toMatchObject({
          content: "modified",
          isError: false,
          meta: { changed: true },
          partial: mode === "background",
        })
        order.push("notify")
      })
      agent.session.on("node", ({ node }) => {
        if (node.type !== "message" || node.message.role !== "tool") return
        const part = node.message.content[0]
        expect(part).toMatchObject({
          id: "c1",
          name: "output",
          content: "modified",
          isError: false,
          meta: { changed: true },
        })
        expect(part.error).toBeUndefined()
        expect(part.partial).toBe(mode === "background")
        order.push("persist")
      })
      try {
        agent.send({ role: "user", content: "go" }, { run: false })
        await agent.step()
        expect(order).toEqual(["before", "hook", "wildcard", "notify", "persist"])
      } finally {
        finish()
        await loaded.plugin.dispose()
        await agent.dispose()
      }
    }
  )

  test("a real session switch awaits and honors a plugin abort before any state changes", async () => {
    const loadModel = vi.fn(async () => mockModel([]))
    const agent = await createAgent({ model: mockModel([]), notify: false, loadModel })
    const previous = agent.session
    const next = await Session.load({ defaults: { modelId: "mock/other", reasoning: "high" } })
    const h = host()
    h.agent = agent
    const result = await loadPlugin(moduleFile("export default () => {}"), h)
    if (!result.ok) throw result.error
    const entered = Promise.withResolvers<void>()
    const release = Promise.withResolvers<void>()
    const changed = vi.fn()
    const reasoning = agent.ctx.reasoning
    const observed = vi.fn()
    result.plugin.api.events.onAny(async (event) => {
      if (event.type !== "session:switch") return
      observed(event.session, event.prev, Reflect.set(event, "head", "other"))
      entered.resolve()
      await release.promise
      event.abort("stay")
    })
    result.plugin.api.events.on("session:ready", changed)
    try {
      const switching = agent.ctx.switchSession(next)
      await entered.promise
      expect(observed.mock.calls).toEqual([
        [
          {
            dir: next.dir,
            head: next.head,
            id: next.id,
            path: next.path,
            workspace: next.settings.workspace,
          },
          {
            dir: previous.dir,
            head: previous.head,
            id: previous.id,
            path: previous.path,
            workspace: previous.settings.workspace,
          },
          false,
        ],
      ])
      expect(Object.isFrozen(observed.mock.calls[0][0])).toBe(true)
      expect(Object.isFrozen(observed.mock.calls[0][1])).toBe(true)
      expect(agent.session).toBe(previous)
      release.resolve()
      expect(await switching).toBe(false)
      expect(agent.session).toBe(previous)
      expect(agent.ctx.reasoning).toBe(reasoning)
      expect(next.started).toBe(false)
      expect(loadModel).not.toHaveBeenCalled()
      expect(changed).not.toHaveBeenCalled()
      await result.plugin.dispose()
      expect(await agent.ctx.switchSession(next)).toBe(true)
      expect(agent.session).toBe(next)
      expect(loadModel).toHaveBeenCalledOnce()
    } finally {
      release.resolve()
      await result.plugin.dispose()
      await agent.dispose()
      await previous.close()
      await next.close()
    }
  })

  test("cancelling a same-session branch checkout preserves the active head", async () => {
    const agent = await createAgent({ model: mockModel([]), notify: false })
    const session = agent.session
    const first = await session.add({ role: "user", content: "first" })
    await session.add({ role: "user", content: "second" })
    const head = session.head
    agent.ctx.on("switch-session", (event, _, ctx) => {
      expect(event.head).toBe(first)
      ctx.abort("keep branch")
    })
    try {
      expect(await agent.ctx.switchSession(session, { head: first })).toBe(false)
      expect(session.head).toBe(head)
      expect(session.messages).toHaveLength(2)
    } finally {
      await agent.dispose()
      await session.close()
    }
  })

  test("session subscriptions rebind before activation listeners and detach old sessions", async () => {
    const { api, plugin, ctx } = await loadEventApi()
    const first = await Session.load()
    const second = await Session.load()
    Object.assign(ctx, { session: first })
    const kinds: string[] = []
    const unexpected = vi.fn()
    try {
      api.events.on("session:node", (event) => {
        expect(Reflect.set(event, "node", {})).toBe(false)
        if (event.node.type === "custom") kinds.push(event.node.kind)
      })
      api.events.on("agent:cwd", unexpected)
      await first.addCustom({ kind: "first", data: {} })
      await first.emit("cwd", { cwd: "/not-a-context-change" })
      expect(unexpected).not.toHaveBeenCalled()
      const ready = vi.fn()
      api.events.on("session:ready", async (event) => {
        ready(event.trigger, event.action)
        await api.session.addCustom({ kind: "activation", data: {} })
      })
      Object.assign(ctx, { session: second })
      await ctx.emit("session", { action: "new", prev: first, session: second })
      await first.addCustom({ kind: "detached", data: {} })
      await second.addCustom({ kind: "second", data: {} })
      expect(kinds).toEqual(["first", "activation", "second"])
      await ctx.emit("session", { action: "checkout", prev: second, session: second })
      expect(kinds).toEqual(["first", "activation", "second", "activation"])
      expect(ready.mock.calls).toEqual([
        ["switch", "new"],
        ["switch", "checkout"],
      ])
      await plugin.dispose()
      await second.addCustom({ kind: "after-disposal", data: {} })
      expect(kinds).toHaveLength(4)
      expect(plugin.logger.error).not.toHaveBeenCalled()
    } finally {
      await plugin.dispose()
      await first.close()
      await second.close()
    }
  })

  test("cancelled switches retain subscriptions and do not attach proposed sessions", async () => {
    const agent = await createAgent({ model: mockModel([]), notify: false })
    const first = agent.session
    const second = await Session.load()
    const h = host()
    h.agent = agent
    const result = await loadPlugin(moduleFile("export default () => {}"), h)
    if (!result.ok) throw result.error
    const seen: string[] = []
    try {
      result.plugin.api.events.on("session:node", (event) => {
        if (event.node.type === "custom") seen.push(event.node.kind)
      })
      result.plugin.api.events.on("session:switch", (event) => event.abort())
      expect(await agent.ctx.switchSession(second)).toBe(false)
      await first.addCustom({ kind: "retained", data: {} })
      await second.addCustom({ kind: "unadopted", data: {} })
      expect(seen).toEqual(["retained"])
    } finally {
      await result.plugin.dispose()
      await agent.dispose()
      await first.close()
      await second.close()
    }
  })

  test.each(["summary", "abort"] as const)(
    "a plugin can %s compaction before the summarizer runs",
    async (mode) => {
      const model = mockModel([])
      const stream = vi.spyOn(model.provider, "stream")
      const agent = await createAgent({ model, notify: false, mask: { enabled: false } })
      const h = host()
      h.agent = agent
      const result = await loadPlugin(moduleFile("export default () => {}"), h)
      if (!result.ok) throw result.error
      const { plugin } = result
      const applied = vi.fn()
      const later = vi.fn()
      try {
        await agent.session.add({ role: "user", content: "original" })
        const head = agent.session.head
        plugin.api.events.on("session:compact-before", async (event) => {
          await Promise.resolve()
          if (mode === "abort") event.abort("keep history")
          else event.summary = "custom checkpoint"
        })
        plugin.api.events.on("session:compact-before", later)
        plugin.api.events.on("session:compact", applied)
        await agent.compact()
        expect(stream).not.toHaveBeenCalled()
        if (mode === "abort") {
          expect(later).not.toHaveBeenCalled()
          expect(applied).not.toHaveBeenCalled()
          expect(agent.session.head).toBe(head)
        } else {
          expect(later).toHaveBeenCalledOnce()
          expect(applied).toHaveBeenCalledOnce()
          expect(agent.session.root).toMatchObject({ type: "compact", to: head })
          expect(justText(agent.messages[0].content)).toContain("custom checkpoint")
        }
        expect(plugin.logger.error).not.toHaveBeenCalled()
      } finally {
        await plugin.dispose()
        await agent.dispose()
        await agent.session.close()
      }
    }
  )

  test("session event mapping exposes lifecycle and compaction but filters internal events", async () => {
    const { api, plugin, ctx } = await loadEventApi()
    const session = await Session.load()
    Object.assign(ctx, { session })
    const types: string[] = []
    try {
      api.events.onAny((event) => {
        types.push(event.type)
      })
      await session.emit("start", { action: "resume" })
      await session.emit("close")
      const compact = { type: "compact" as const, uuid: "compact" }
      await session.emit("compact", { node: compact as never })
      await session.emit("model", { model: "not-a-context-change" })
      await session.emit("reasoning", { effort: "off" })
      expect(types).toEqual(["session:close", "session:compact"])
      expect(plugin.logger.error).not.toHaveBeenCalled()
    } finally {
      await plugin.dispose()
      await session.close()
    }
  })

  test("context notifications use agent-prefixed names and the reasoning payload field", async () => {
    const { api, plugin, ctx } = await loadEventApi()
    const seen: string[] = []
    const model = mockModel([])
    api.events.on("agent:cwd", (event) => {
      expect(event.cwd).toBe("/next")
      expect(event.prev).toBe("/repo")
      seen.push(event.type)
    })
    api.events.on("agent:model", (event) => {
      expect(event.model).toBe(model)
      seen.push(event.type)
    })
    api.events.on("agent:reasoning", (event) => {
      expect(event.reasoning).toBe("high")
      expect(event.prev).toBe("off")
      expect(event).not.toHaveProperty("effort")
      seen.push(event.type)
    })
    try {
      await ctx.emit("cwd", { cwd: "/next", prev: "/repo" })
      await ctx.emit("model", { model })
      await ctx.emit("reasoning", { reasoning: "high", prev: "off" })
      expect(seen).toEqual(["agent:cwd", "agent:model", "agent:reasoning"])
      expect(plugin.logger.error).not.toHaveBeenCalled()
    } finally {
      await plugin.dispose()
    }
  })

  test("events API forwards agent and context events and supports listener removal", async () => {
    const h = host()
    const agent = Object.assign(new Emitter(), h.agent)
    const { on: _on, ...ctxProps } = h.agent.ctx as any
    const ctx = Object.assign(new Emitter(), ctxProps, { agent })
    h.agent = Object.assign(agent, { ctx }) as unknown as FakeHost["agent"]
    const result = await loadPlugin(moduleFile("export default function plugin() {}"), h)
    expect(result.ok).toBe(true)
    if (!result.ok) throw result.error

    const api = result.plugin.api
    const any = vi.fn()
    const status = vi.fn()
    const once = vi.fn()
    const session = vi.fn((event) => event.abort("nope"))

    api.events
      .onAny(any)
      .on("agent:status", status)
      .once("agent:start", once)
      .on("session:switch", session)
    await (agent as any).emit("status", { status: { phase: "busy" } })
    await (agent as any).emit("start")
    await (agent as any).emit("start")

    expect(any).toHaveBeenCalledWith(expect.objectContaining({ type: "agent:status" }), api)
    expect(status).toHaveBeenCalledWith(
      expect.objectContaining({ status: { phase: "busy" }, type: "agent:status" }),
      api
    )
    expect(once).toHaveBeenCalledTimes(1)

    await (ctx as any).emitSerial("switch-session", { session: ctx.session })
    expect(session).toHaveBeenCalledWith(
      expect.objectContaining({
        abort: expect.any(Function),
        signal: expect.any(AbortSignal),
        type: "session:switch",
      }),
      api
    )

    api.events.off("agent:status", status).offAny(any)
    await (agent as any).emit("status", { status: { phase: "idle" } })
    expect(status).toHaveBeenCalledTimes(1)
    expect(any).toHaveBeenCalledTimes(3)
  })
})

describe("ui.view", () => {
  const cleanups: (() => Promise<void>)[] = []
  afterEach(async () => {
    for (const cleanup of cleanups.splice(0).toReversed()) await cleanup()
  })

  async function setup() {
    const h = host()
    const config: ResolvedConfig = structuredClone(defaultSettings)
    Object.assign(h.config, { $: config })
    const state = createStore<AppState>({
      busy: false,
      cwd: "/repo",
      scroll: { below: 0, offset: 0, total: 0 },
      startup: { ready: {} },
      status: "ready",
      view: config.ui.viewCycle[0],
      views: structuredClone(config.ui.views),
      working: false,
    })
    h.state = state
    const result = await loadPlugin(moduleFile("export default function plugin() {}"), h)
    if (!result.ok) throw result.error
    const plugin = result.plugin
    cleanups.push(() => plugin.dispose())
    return { api: plugin.api.ui, config, h, plugin, state }
  }

  test("reads and selects existing views reactively without writing config", async () => {
    const { api, config, state } = await setup()
    let mode: string | undefined
    const off = effect(() => {
      mode = api.view.mode
    })
    try {
      expect(api.view).toEqual({ ...config.ui.views.preview, name: "preview" })
      api.view = "compact"
      expect(state.view).toBe("compact")
      expect(api.state.view).toBe("compact")
      expect(mode).toBe("compact")
      expect(config.ui.viewCycle[0]).toBe("preview")
    } finally {
      off()
    }
  })

  test("an unknown active view falls back to the configured default, not insertion order", async () => {
    const { api, config, state } = await setup()
    config.ui.viewCycle = ["compact", "full"]
    state.view = "missing"
    expect(api.view).toEqual({ name: "compact", ...config.ui.views.compact })
    api.view = "full"
    expect(api.view).toEqual({ name: "full", ...config.ui.views.full })
  })

  test("defines and replaces a runtime view, rather than merging its old overrides", async () => {
    const { api, config, state } = await setup()
    const before = state.views
    api.view = { name: "focus", mode: "preview", reasoning: "hidden", tool: { "*": "compact" } }
    expect(state.views).not.toBe(before)
    expect(Object.hasOwn(state.views.focus!, "name")).toBe(false)
    expect(api.view).toMatchObject({ name: "focus", mode: "preview", reasoning: "hidden" })
    expect(Object.hasOwn(config.ui.views, "focus")).toBe(false)
    expect(config.ui.viewCycle).not.toContain("focus")

    let mode = ""
    const off = effect(() => {
      mode = resolveStreamMode(state.views[state.view]!, "tool", "read")
    })
    try {
      expect(mode).toBe("compact")
      api.view = { name: "focus", mode: "full" }
      expect(mode).toBe("full")
      expect(api.view).toEqual({ name: "focus", mode: "full" })
      expect(api.view.tool).toBeUndefined()
      expect(api.view.reasoning).toBeUndefined()
    } finally {
      off()
    }
  })

  test.each(["missing", "toString", "constructor", "__proto__"])(
    "rejects absent view %s without changing state",
    async (name) => {
      const { api, state } = await setup()
      const before = state.views
      expect(() => {
        api.view = name
      }).toThrow("View does not exist")
      expect(state.view).toBe("preview")
      expect(state.views).toBe(before)
    }
  )

  test("rejects an own view entry whose definition is undefined", async () => {
    const { api, state } = await setup()
    state.views = { ...state.views, missing: undefined }
    const before = state.views
    expect(Object.hasOwn(state.views, "missing")).toBe(true)
    expect(() => {
      api.view = "missing"
    }).toThrow("View does not exist")
    expect(state.view).toBe("preview")
    expect(state.views).toBe(before)
  })

  test("allows view names that also exist on JavaScript objects or stores", async () => {
    const { api } = await setup()
    for (const name of ["set", "toString", "constructor", "__proto__"]) {
      api.view = { name, mode: "full" }
      api.view = "preview"
      api.view = name
      expect(api.view).toEqual({ name, mode: "full" })
    }
  })

  test("unloading a plugin does not roll back its shared view selection or definitions", async () => {
    const { api, plugin, state } = await setup()
    api.view = { name: "focus", mode: "compact" }
    await plugin.dispose()
    expect(state.view).toBe("focus")
    expect(state.views.focus).toEqual({ mode: "compact" })
    expect(() => api.view).toThrow("is not loaded")
    expect(() => {
      api.view = "full"
    }).toThrow("is not loaded")
  })

  test("headless state uses the configured default and view assignment is a no-op", async () => {
    const { api, config, h } = await setup()
    config.ui.viewCycle = ["focus"]
    config.ui.views.focus = { mode: "full", reasoning: "compact" }
    ;(h as PluginHost).renderer = undefined
    h.state = undefined
    expect(api.state.view).toBe("focus")
    expect(api.view).toEqual({ name: "focus", mode: "full", reasoning: "compact" })
    api.view = "compact"
    api.view = { name: "temporary", mode: "compact" }
    expect(api.view.name).toBe("focus")
    expect(Object.hasOwn(config.ui.views, "temporary")).toBe(false)
  })
})
