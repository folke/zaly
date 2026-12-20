import type { StreamEvent, ToolResult } from "@zaly/ai"
import type { Agent } from "../src/agent.ts"
import type { BashToolMeta } from "../src/tools/bash.ts"

import { defineTool, justText, toParts } from "@zaly/ai"
import { stripAnsi } from "@zaly/shared/ansi"
import { which } from "@zaly/shared/process"
import { shellQuote } from "@zaly/shared/shell"
import { execFileSync } from "node:child_process"
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  realpathSync,
  readFileSync,
  rmSync,
  symlinkSync,
  utimesSync,
  writeFileSync,
} from "node:fs"
import { homedir, tmpdir } from "node:os"
import { join } from "pathe"
import { Type } from "typebox"
import { describe, expect, test, vi } from "vitest"
import { bashTool } from "../src/tools/bash.ts"
import { editTool } from "../src/tools/edit.ts"
import { fetchTool } from "../src/tools/fetch.ts"
import { findTool } from "../src/tools/find.ts"
import { grepTool } from "../src/tools/grep.ts"
import { readTool } from "../src/tools/read.ts"
import { writeTool } from "../src/tools/write.ts"
import { Sandbox } from "../src/utils/sandbox.ts"
import { loadAgent, mockModel } from "./helpers.ts"

const testWithRg = test.skipIf(!which("rg"))

/** Two-script model: turn 1 calls the named tool, turn 2 stops naturally. */
const callThenStop = (toolName: string, params = {}, id = "c1"): StreamEvent[][] => [
  [
    { id, name: toolName, params, type: "tool-call" },
    { finishReason: "tool-calls", type: "finish", usage: { input: 1, output: 1 } },
  ],
  [
    { delta: "done", type: "text-delta" },
    { finishReason: "stop", type: "finish", usage: { input: 1, output: 1 } },
  ],
]

const lastToolPart = (agent: Agent) => {
  for (let i = agent.messages.length - 1; i >= 0; i--) {
    const m = agent.messages[i]
    if (m.role === "tool") return m.content[0]
  }
  return undefined
}

const runWithTimeout = async (agent: Agent, ms = 2000) => {
  const timeout = new Promise<never>((_, reject) =>
    setTimeout(() => reject(new Error(`agent.run() did not settle within ${ms}ms`)), ms)
  )
  return await Promise.race([agent.run(), timeout])
}

test.each([
  { approval: false, count: 0, preset: "readonly" },
  { approval: true, count: 1, preset: "readonly" },
  { approval: true, count: 0, preset: "yolo" },
] as const)(
  "request_permission is exposed $count times for $preset with approval=$approval",
  async ({ approval, count, preset }) => {
    const reserved = defineTool({
      name: "request_permission",
      params: () => Type.Object({}),
      call: async () => "must not use caller-supplied permission tool",
    })
    const agent = await loadAgent({
      allow: approval ? async () => true : undefined,
      model: mockModel([]),
      permissions: { preset },
      tools: [reserved],
    })
    try {
      const tools = await agent.tools()
      expect(tools.filter((tool) => tool.name === "request_permission")).toHaveLength(count)
      expect(tools).not.toContain(reserved)
    } finally {
      await agent.dispose()
    }
  }
)

test("explicit approvals reach the Bash policy for the requesting turn only", async () => {
  const cwd = realpathSync(mkdtempSync(join(tmpdir(), "zaly-permission-turn-")))
  const target = join(cwd, "build")
  const allow = vi.fn(async () => true)
  const policies = vi.fn()
  const inspect = defineTool({
    name: "inspect",
    params: () => Type.Object({}),
    async call(_, ctx) {
      policies(await ctx.permissions?.shell(cwd))
      return "checked"
    },
  })
  try {
    const [request] = callThenStop("request_permission", {
      desc: "Build artifacts",
      kind: "write",
      path: target,
    })
    const [first, stop] = callThenStop("inspect", {}, "c2")
    const [second] = callThenStop("inspect", {}, "c3")
    const agent = await loadAgent({
      allow,
      cwd,
      model: mockModel([request!, first!, stop!, second!, stop!]),
      permissions: { preset: "readonly" },
      tools: [inspect],
    })
    await runWithTimeout(agent)
    expect(allow).toHaveBeenCalledTimes(1)
    expect(allow).toHaveBeenCalledWith(expect.objectContaining({ desc: "Build artifacts" }))
    expect(policies).toHaveBeenNthCalledWith(1, expect.objectContaining({ allowWrite: [target] }))
    await runWithTimeout(agent)
    expect(policies).toHaveBeenNthCalledWith(2, expect.objectContaining({ allowWrite: [] }))
  } finally {
    rmSync(cwd, { force: true, recursive: true })
  }
})

test("network approvals reach fetch and new Bash policies for one turn", async () => {
  const path = "example.invalid:443"
  const allow = vi.fn(async () => false).mockResolvedValueOnce(true)
  const policies = vi.fn()
  const inspect = defineTool({
    name: "inspect_network",
    params: () => Type.Object({}),
    async call(_, ctx) {
      const policy = await ctx.permissions?.shell(ctx.cwd!)
      policies(policy?.networkGrants)
      await ctx.permissions?.fetch(new URL("https://example.invalid/path"))
      return "checked"
    },
  })
  const [request] = callThenStop("request_permission", {
    desc: "Download docs",
    kind: "network",
    path,
  })
  const [first, stop] = callThenStop("inspect_network", {}, "c2")
  const [second] = callThenStop("inspect_network", {}, "c3")
  const agent = await loadAgent({
    allow,
    model: mockModel([request!, first!, stop!, second!, stop!]),
    permissions: { preset: "readonly", read: { allow: ["*"] } },
    tools: [inspect],
  })
  await runWithTimeout(agent)
  expect(allow).toHaveBeenCalledTimes(1)
  expect(allow).toHaveBeenCalledWith(
    expect.objectContaining({ access: { kind: "network", path }, desc: "Download docs" })
  )
  expect(policies).toHaveBeenNthCalledWith(1, [path])
  expect(lastToolPart(agent)?.isError).toBe(false)
  await runWithTimeout(agent)
  expect(policies).toHaveBeenNthCalledWith(2, [])
  expect(allow).toHaveBeenCalledTimes(2)
  expect(lastToolPart(agent)?.error?.code).toBe("PERMISSION_DENIED")
})

test.each([
  ["example.invalid:443", "PERMISSION_DENIED"],
  ["example.invalid", "INVALID_INPUT"],
  ["*.example.invalid:443", "INVALID_INPUT"],
  ["https://example.invalid:443", "INVALID_INPUT"],
])("explicit network request %s fails without prompting", async (path, code) => {
  const allow = vi.fn(async () => true)
  const agent = await loadAgent({
    allow,
    model: mockModel(
      callThenStop("request_permission", { desc: "Download docs", kind: "network", path })
    ),
    permissions: { network: { deny: ["example.invalid"] }, preset: "readonly" },
    tools: [],
  })
  await runWithTimeout(agent)
  expect(lastToolPart(agent)?.error?.code).toBe(code)
  expect(allow).not.toHaveBeenCalled()
})

test("explicit requests cannot prompt past a hard deny", async () => {
  const cwd = realpathSync(mkdtempSync(join(tmpdir(), "zaly-permission-deny-")))
  const allow = vi.fn(async () => true)
  try {
    const agent = await loadAgent({
      allow,
      cwd,
      model: mockModel(
        callThenStop("request_permission", {
          desc: "Needed for build",
          kind: "write",
          path: "blocked",
        })
      ),
      permissions: { root: cwd, write: { deny: ["blocked"] } },
      tools: [],
    })
    await runWithTimeout(agent)
    expect(lastToolPart(agent)?.error?.code).toBe("PERMISSION_DENIED")
    expect(allow).not.toHaveBeenCalled()
  } finally {
    rmSync(cwd, { force: true, recursive: true })
  }
})

describe("real tools do not leave the agent stuck in running-tools", () => {
  test("yolo Bash runs without a command approval gate", async () => {
    const agent = await loadAgent({
      model: mockModel([
        [
          {
            id: "bash-1",
            name: "bash",
            params: { command: "ls", description: "list files", limit: 20, timeout: 1000 },
            type: "tool-call",
          },
          { finishReason: "tool-calls", type: "finish", usage: { input: 1, output: 1 } },
        ],
        [{ finishReason: "stop", type: "finish", usage: { input: 1, output: 1 } }],
      ]),
      permissions: { preset: "yolo" },
      tools: [bashTool],
    })

    await runWithTimeout(agent)

    expect(agent.status).toBe("idle")
    const part = lastToolPart(agent)
    if (!part) throw new Error("expected tool-result")
    expect(part.isError).toBe(false)
  })

  test("caller-initiated Bash can opt out without changing agent permissions", async () => {
    const params = { command: 'printf "%s" "$ZALY_TEST_SHELL_ENV"' }
    const agent = await loadAgent({
      env: { ...process.env, ZALY_TEST_SHELL_ENV: "manual-shell-ok" },
      model: mockModel(callThenStop("bash", params)),
      permissions: { preset: "readonly", read: { deny: ["."] } },
      tools: [bashTool],
    })
    const { result } = await agent.useTool<typeof bashTool>("bash", params, "User shell command", {
      sandbox: false,
    })
    expect(result.isError).toBe(false)
    expect(JSON.stringify(result.content)).toContain("manual-shell-ok")
    await runWithTimeout(agent)
    expect(lastToolPart(agent)?.error?.code).toBe("PERMISSION_DENIED")
  })

  test("readonly Bash does not fall back to an unrestricted shell when sandboxing is unavailable", async () => {
    const unavailable = Object.getOwnPropertyDescriptor(Sandbox, "unavailable")!
    Object.defineProperty(Sandbox, "unavailable", {
      configurable: true,
      get: () => "Test sandbox unavailable",
    })
    try {
      const agent = await loadAgent({
        model: mockModel(callThenStop("bash", { command: "echo must-not-run" })),
        permissions: { preset: "readonly" },
        tools: [bashTool],
      })
      await runWithTimeout(agent)
      expect(lastToolPart(agent)?.error?.code).toBe("PERMISSION_DENIED")
    } finally {
      Object.defineProperty(Sandbox, "unavailable", unavailable)
    }
  })

  test.skipIf(process.env.ZALY_TEST_SRT !== "1")(
    "Bash uses SRT for workspace/temp writes and read isolation",
    async () => {
      const root = realpathSync(mkdtempSync(join(tmpdir(), "zaly-bash-sandbox-")))
      const cwd = join(root, "workspace")
      const outside = join(root, "outside.txt")
      const tempFile = join(root, "temp-output.txt")
      try {
        mkdirSync(cwd)
        writeFileSync(outside, "outside-marker")
        writeFileSync(join(cwd, "private.txt"), "private-marker")
        const protectedFile = join(cwd, "protected file.txt")
        writeFileSync(protectedFile, "protected")
        const tempPaths = [tempFile, tempFile, ...[1, 2, 3].map((i) => `${tempFile}.${i}`)]
        const writes = await Promise.all(
          tempPaths.map(async (path) => `: > ${await shellQuote([path])}`)
        )
        const command = [
          'printf "%s" "$ZALY_TEST_SHELL_ENV" > local.txt && cat local.txt',
          "cat private.txt",
          `cat ${await shellQuote([outside])}`,
          `: > ${await shellQuote([protectedFile])}`,
          ...writes,
        ].join("; ")
        const agent = await loadAgent({
          cwd,
          env: { ...process.env, ZALY_TEST_SHELL_ENV: "workspace-ok\n$literal" },
          model: mockModel(callThenStop("bash", { command })),
          permissions: {
            preset: "permissive",
            read: { deny: ["private.txt", outside] },
            write: { deny: [protectedFile] },
          },
          tools: [bashTool],
        })
        await runWithTimeout(agent, 5000)
        const part = lastToolPart(agent)
        const text = stripAnsi(justText(part?.content ?? ""))
        expect(text).toContain("workspace-ok\n$literal")
        expect(text).not.toContain("outside-marker")
        expect(text).not.toContain("private-marker")
        expect(existsSync(tempFile)).toBe(true)
      } finally {
        rmSync(root, { force: true, recursive: true })
      }
    }
  )

  test.skipIf(process.env.ZALY_TEST_SRT !== "1")(
    "git status works in a readonly sandbox without an index lock",
    async () => {
      const cwd = realpathSync(mkdtempSync(join(tmpdir(), "zaly-git-status-")))
      try {
        execFileSync("git", ["init", "-q"], { cwd })
        const file = join(cwd, "tracked.txt")
        writeFileSync(file, "tracked")
        execFileSync("git", ["add", "--", "tracked.txt"], { cwd })
        utimesSync(file, 100, 100)
        const agent = await loadAgent({
          cwd,
          model: mockModel(
            callThenStop("bash", {
              command: String.raw`git status --porcelain && printf 'status-ok\n'`,
            })
          ),
          permissions: { preset: "readonly" },
          tools: [bashTool],
        })
        await runWithTimeout(agent, 5000)
        const part = lastToolPart(agent)
        expect(justText(part?.content ?? "")).toContain("A  tracked.txt")
        expect(justText(part?.content ?? "")).toContain("status-ok")
        expect(JSON.stringify(part?.meta)).not.toContain("index.lock")
        expect(existsSync(join(cwd, ".git/index.lock"))).toBe(false)
      } finally {
        rmSync(cwd, { force: true, recursive: true })
      }
    }
  )

  test.skipIf(process.env.ZALY_TEST_SRT !== "1")(
    "a writable project can stage files without granting writes to Git hooks or config",
    async () => {
      const cwd = realpathSync(mkdtempSync(join(tmpdir(), "zaly-git-write-")))
      try {
        execFileSync("git", ["init", "-q"], { cwd })
        mkdirSync(join(cwd, ".git/hooks"), { recursive: true })
        const config = join(cwd, ".git/config")
        const original = readFileSync(config, "utf8")
        writeFileSync(join(cwd, "tracked.txt"), "tracked")
        const command = [
          "git add -- tracked.txt && echo staged-ok",
          ": >> .git/hooks/probe",
          "echo probe >> .git/config",
        ].join("; ")
        const agent = await loadAgent({
          cwd,
          model: mockModel(callThenStop("bash", { command })),
          permissions: { preset: "readonly", write: { allow: ["."] } },
          tools: [bashTool],
        })
        await runWithTimeout(agent, 5000)
        const part = lastToolPart(agent)
        expect(justText(part?.content ?? "")).toContain("staged-ok")
        expect(
          execFileSync("git", ["diff", "--cached", "--name-only"], { cwd, encoding: "utf8" }).trim()
        ).toBe("tracked.txt")
        expect(JSON.stringify(part?.meta)).not.toContain("index.lock")
        expect(existsSync(join(cwd, ".git/hooks/probe"))).toBe(false)
        expect(readFileSync(config, "utf8")).toBe(original)
      } finally {
        rmSync(cwd, { force: true, recursive: true })
      }
    }
  )

  testWithRg("find with default permissions commits a tool result and stops", async () => {
    const agent = await loadAgent({
      model: mockModel(callThenStop("find")),
      permissions: {},
      tools: [findTool],
    })

    await runWithTimeout(agent)

    expect(agent.status).toBe("idle")
    const part = lastToolPart(agent)
    if (!part) throw new Error("expected tool-result")
    expect(part.isError).toBe(false)
  })
})

describe("search permissions", () => {
  testWithRg.each([findTool, grepTool])(
    "$name searches a whole workspace without asking",
    async (tool) => {
      const cwd = realpathSync(mkdtempSync(join(tmpdir(), "zaly-search-policy-")))
      const allow = vi.fn(async () => false)
      try {
        writeFileSync(join(cwd, ".env"), "needle")
        const params = tool.name === "grep" ? { paths: [".env"], pattern: "needle" } : {}
        const agent = await loadAgent({
          allow,
          cwd,
          model: mockModel(callThenStop(tool.name, params)),
          tools: [tool],
        })
        await runWithTimeout(agent)
        const part = lastToolPart(agent)
        expect(part?.isError).toBe(false)
        expect(justText(part?.content ?? "")).toContain(".env")
        expect(allow).not.toHaveBeenCalled()
      } finally {
        rmSync(cwd, { force: true, recursive: true })
      }
    }
  )

  test("rejects a glob deny before dispatch", async () => {
    await expect(loadAgent({ permissions: { read: { deny: ["**/*.secret"] } } })).rejects.toThrow(
      /literal path/
    )
  })

  testWithRg.each([findTool, grepTool])(
    "$name excludes denied subtrees outside the command cwd",
    async (tool) => {
      const cwd = realpathSync(mkdtempSync(join(tmpdir(), "zaly-search-policy-")))
      try {
        mkdirSync(join(cwd, "private "))
        mkdirSync(join(cwd, "private"))
        mkdirSync(join(cwd, "subdir"))
        mkdirSync(join(cwd, ".git"))
        writeFileSync(join(cwd, "private ", "blocked.txt"), "needle blocked")
        writeFileSync(join(cwd, "private", "visible.txt"), "needle visible")
        const params = {
          glob: ["*.txt"],
          paths: [cwd],
          ...(tool.name === "grep" ? { pattern: "needle" } : {}),
        }
        const agent = await loadAgent({
          cwd: join(cwd, "subdir"),
          model: mockModel(callThenStop(tool.name, params)),
          permissions: { read: { deny: ["private "] } },
          tools: [tool],
        })
        await runWithTimeout(agent)
        const part = lastToolPart(agent)
        expect(part?.isError).toBe(false)
        const text = stripAnsi(justText(part?.content ?? ""))
        expect(text).toContain("visible.txt")
        expect(text).not.toContain("blocked.txt")
      } finally {
        rmSync(cwd, { force: true, recursive: true })
      }
    }
  )

  testWithRg.each([findTool, grepTool])("$name rejects an explicitly denied file", async (tool) => {
    const cwd = realpathSync(mkdtempSync(join(tmpdir(), "zaly-search-policy-")))
    try {
      writeFileSync(join(cwd, "blocked.txt"), "needle blocked")
      const allow = vi.fn(async () => true)
      const params = {
        paths: ["blocked.txt"],
        ...(tool.name === "grep" ? { pattern: "needle" } : {}),
      }
      const agent = await loadAgent({
        allow,
        cwd,
        model: mockModel(callThenStop(tool.name, params)),
        permissions: { read: { deny: ["blocked.txt"] } },
        tools: [tool],
      })
      await runWithTimeout(agent)
      expect(lastToolPart(agent)?.error?.code).toBe("PERMISSION_DENIED")
      expect(allow).not.toHaveBeenCalled()
    } finally {
      rmSync(cwd, { force: true, recursive: true })
    }
  })

  testWithRg.each([findTool, grepTool])(
    "$name refuses an explicit symlink to a denied directory",
    async (tool) => {
      const cwd = realpathSync(mkdtempSync(join(tmpdir(), "zaly-search-policy-")))
      try {
        mkdirSync(join(cwd, "private"))
        symlinkSync(join(cwd, "private"), join(cwd, "alias"), "dir")
        const agent = await loadAgent({
          cwd,
          model: mockModel(
            callThenStop(tool.name, {
              paths: ["alias"],
              ...(tool.name === "grep" ? { pattern: "needle" } : {}),
            })
          ),
          permissions: { read: { deny: ["private/"] } },
          tools: [tool],
        })
        await runWithTimeout(agent)
        expect(lastToolPart(agent)?.error?.code).toBe("PERMISSION_DENIED")
      } finally {
        rmSync(cwd, { force: true, recursive: true })
      }
    }
  )
})

test("fetch asks about the initial HTTPS destination under strict", async () => {
  const allow = vi.fn(async () => false)
  const agent = await loadAgent({
    allow,
    model: mockModel(callThenStop("fetch", { url: "https://example.invalid/path" })),
    permissions: { preset: "readonly" },
    tools: [fetchTool],
  })
  await runWithTimeout(agent)
  expect(allow).toHaveBeenCalledWith(
    expect.objectContaining({
      access: { kind: "network", path: "example.invalid:443" },
    })
  )
  expect(lastToolPart(agent)?.error?.code).toBe("PERMISSION_DENIED")
})

test.skipIf(process.env.ZALY_TEST_SRT !== "1")(
  "Bash asks through SRT for unmatched destinations",
  async () => {
    const allow = vi.fn(async () => false)
    const agent = await loadAgent({
      allow,
      model: mockModel(
        callThenStop("bash", { command: "curl -sS --max-time 2 http://example.invalid/" })
      ),
      permissions: { preset: "readonly", read: { allow: ["*"] } },
      tools: [bashTool],
    })
    await runWithTimeout(agent, 5000)
    expect(allow).toHaveBeenCalledWith(
      expect.objectContaining({
        access: { kind: "network", path: "example.invalid:80" },
      })
    )
  }
)

test.skipIf(process.env.ZALY_TEST_SRT !== "1")(
  "SRT uses a turn grant without prompting again, and the next turn asks",
  async () => {
    const path = "127.0.0.1:9"
    const allow = vi.fn(async () => false).mockResolvedValueOnce(true)
    const [request] = callThenStop("request_permission", {
      desc: "Check the local endpoint",
      kind: "network",
      path,
    })
    const command = 'curl -sS --noproxy "" --max-time 2 http://127.0.0.1:9/'
    const [first, stop] = callThenStop("bash", { command }, "c2")
    const [second] = callThenStop("bash", { command }, "c3")
    const agent = await loadAgent({
      allow,
      model: mockModel([request!, first!, stop!, second!, stop!]),
      permissions: { preset: "readonly", read: { allow: ["*"] } },
      tools: [bashTool],
    })
    await runWithTimeout(agent, 5000)
    expect(allow).toHaveBeenCalledTimes(1)
    await runWithTimeout(agent, 5000)
    expect(allow).toHaveBeenCalledTimes(2)
    expect(allow).toHaveBeenLastCalledWith(
      expect.objectContaining({ access: { kind: "network", path } })
    )
  }
)

describe("missing file grant confirmation", () => {
  const outside = join(homedir(), "zaly-outside-workspace", ".env")
  test.each([
    { preset: "permissive", approve: undefined, runs: false },
    { preset: "permissive", approve: false, runs: false },
    { preset: "permissive", approve: true, runs: true },
    { preset: "yolo", approve: undefined, runs: true },
  ] as const)(
    "$preset with approval=$approve allows outside writes=$runs",
    async ({ preset, approve, runs }) => {
      for (const scope of ["read", "write"] as const) {
        let toolRan = false
        const seen: { scope: string; input: string; reason: string }[] = []
        const tool = defineTool({
          name: "sensitive",
          parallel: true,
          params: () => Type.Object({}),
          async preflight(_args, ctx) {
            await ctx.permissions?.[scope](outside)
          },
          call() {
            toolRan = true
            return "ok"
          },
        })
        const agent = await loadAgent({
          model: mockModel(callThenStop("sensitive")),
          permissions: { preset },
          tools: [tool],
          allow:
            approve === undefined
              ? undefined
              : async (req) => {
                  if (req.access.kind !== scope) throw new Error("Wrong access kind")
                  seen.push({ scope: req.access.kind, input: req.access.path, reason: req.reason })
                  return approve
                },
        })
        await agent.run()
        const allowed = scope === "read" || runs
        expect(toolRan).toBe(allowed)
        if (!allowed) expect(lastToolPart(agent)?.error?.code).toBe("PERMISSION_DENIED")
        if (scope === "read") expect(seen).toEqual([])
        else if (approve !== undefined)
          expect(seen).toEqual([
            {
              scope,
              input: outside,
              reason: `${outside}: no ${scope} grant`,
            },
          ])
      }
    }
  )
})

test.each([true, false])(
  "background MCP permission checks after turn end (configured allow: %s)",
  async (allowed) => {
    const release = Promise.withResolvers<void>()
    const completed = Promise.withResolvers<ToolResult>()
    const allow = vi.fn(async () => true)
    const tool = defineTool({
      name: "delayed_camera",
      params: () => Type.Object({}),
      call: async (_, ctx) => {
        await release.promise
        if (!ctx.permissions) throw new Error("Missing permissions")
        await ctx.permissions.mcp("camera.snapshot")
        return "snapshot allowed"
      },
    })
    const agent = await loadAgent({
      allow,
      heartbeatMs: undefined,
      model: mockModel(callThenStop(tool.name)),
      permissions: {
        preset: "readonly",
        mcp: { tools: { allow: allowed ? ["camera.snapshot"] : [] } },
      },
      tools: [tool],
    })
    agent.tasks.graceMs = 1
    agent.tasks.on("task-done", ({ result }) => completed.resolve(result))
    try {
      await runWithTimeout(agent)
      expect(agent.tasks.running()).toHaveLength(1)
      release.resolve()
      const result = await completed.promise
      if (allowed) {
        expect(result.isError).not.toBe(true)
        expect(justText(result.content)).toBe("snapshot allowed")
      } else {
        expect(result.error?.message).toBe("The requesting turn has ended.")
      }
      expect(allow).not.toHaveBeenCalled()
    } finally {
      release.resolve()
      await agent.dispose()
    }
  }
)

test("editing project config asks once for the directory and permits creating a plugin", async () => {
  const cwd = realpathSync(mkdtempSync(join(tmpdir(), "zaly-config-approval-")))
  const config = join(cwd, ".zaly")
  mkdirSync(config)
  const file = join(config, "config.json")
  const plugin = join(config, "plugins", "example.ts")
  writeFileSync(file, "{}")
  const allow = vi.fn(async () => true)
  const [edit] = callThenStop("edit", {
    path: file,
    edits: [{ oldText: "{}", newText: '{"ui":{"images":false}}' }],
  })
  const [write, stop] = callThenStop(
    "write",
    { path: plugin, content: "export default () => {}" },
    "plugin-write"
  )
  const agent = await loadAgent({
    allow,
    cwd,
    model: mockModel([edit!, write!, stop!]),
    permissions: { preset: "permissive" },
    tools: [editTool, writeTool],
  })
  try {
    await runWithTimeout(agent)
    expect(readFileSync(file, "utf8")).toContain('"images":false')
    expect(readFileSync(plugin, "utf8")).toBe("export default () => {}")
    expect(allow).toHaveBeenCalledTimes(1)
    expect(allow).toHaveBeenCalledWith(
      expect.objectContaining({ access: { kind: "write", path: config }, turn: true })
    )
  } finally {
    await agent.dispose()
    rmSync(cwd, { force: true, recursive: true })
  }
})

test.skipIf(process.env.ZALY_TEST_SRT !== "1")(
  "approved config directory is writable in Bash while explicit denies still win",
  async () => {
    const cwd = realpathSync(mkdtempSync(join(tmpdir(), "zaly-config-bash-")))
    const config = join(cwd, ".zaly")
    mkdirSync(config)
    const blocked = join(config, "blocked.json")
    writeFileSync(blocked, "keep")
    const allow = vi.fn(async () => true)
    const [request] = callThenStop("request_permission", {
      kind: "write",
      path: join(config, "config.json"),
      desc: "Configure the project",
    })
    const [bash, stop] = callThenStop(
      "bash",
      {
        command: String.raw`printf config-ok > .zaly/config.json; printf overwritten > .zaly/blocked.json; printf '\nfinished\n'`,
      },
      "config-bash"
    )
    const agent = await loadAgent({
      allow,
      cwd,
      model: mockModel([request!, bash!, stop!]),
      permissions: { preset: "permissive", write: { deny: [blocked] } },
      tools: [bashTool],
    })
    try {
      await runWithTimeout(agent, 10_000)
      expect(readFileSync(join(config, "config.json"), "utf8")).toBe("config-ok")
      expect(readFileSync(blocked, "utf8")).toBe("keep")
      expect(allow).toHaveBeenCalledTimes(1)
      expect(allow).toHaveBeenCalledWith(
        expect.objectContaining({ access: { kind: "write", path: config } })
      )
    } finally {
      await agent.dispose()
      rmSync(cwd, { force: true, recursive: true })
    }
  }
)

test.skipIf(process.platform === "win32" || process.env.ZALY_TEST_SRT !== "1")(
  "permissive Bash allows cache/state writes but preserves credentials and explicit denies",
  async () => {
    const root = realpathSync(mkdtempSync(join(tmpdir(), "zaly-cache-policy-")))
    const cwd = join(root, "workspace")
    const cache = join(root, "cache")
    const state = join(root, "state")
    const previous = {
      XDG_CACHE_HOME: process.env.XDG_CACHE_HOME,
      XDG_STATE_HOME: process.env.XDG_STATE_HOME,
      ZALY_STATE: process.env.ZALY_STATE,
    }
    process.env.XDG_CACHE_HOME = cache
    process.env.XDG_STATE_HOME = state
    process.env.ZALY_STATE = join(state, "zaly")
    const write = join(cache, "pkg/data")
    const denied = join(cache, "private")
    const outside = join(root, "settings.json")
    const credential = join(state, "zaly/auth.json")
    let agent: Agent | undefined
    try {
      mkdirSync(cwd)
      mkdirSync(cache, { recursive: true })
      mkdirSync(join(state, "zaly"), { recursive: true })
      writeFileSync(denied, "protected")
      writeFileSync(outside, "protected settings")
      writeFileSync(credential, "{}")
      const probe = [
        `mkdir -p '${cache}/pkg'; printf cache > '${write}'`,
        `mkdir -p '${state}/tool' '${state}/zaly'; printf state > '${state}/tool/state.json'`,
        `if printf forbidden > '${denied}'; then exit 90; fi`,
        `if printf forbidden > '${outside}'; then exit 91; fi`,
        `if printf forbidden > '${credential}'; then exit 92; fi`,
        "printf cache-check-ok",
      ].join("\n")
      agent = await loadAgent({
        cwd,
        permissions: { preset: "permissive", write: { deny: [denied, outside] } },
        tools: [bashTool],
        model: mockModel(callThenStop("bash", { command: probe })),
      })
      await runWithTimeout(agent, 5000)
      expect(lastToolPart(agent)).toMatchObject({ meta: { code: 0 } })
      expect(readFileSync(write, "utf8")).toBe("cache")
      expect(readFileSync(join(state, "tool/state.json"), "utf8")).toBe("state")
      expect(readFileSync(denied, "utf8")).toBe("protected")
      expect(readFileSync(outside, "utf8")).toBe("protected settings")
      expect(readFileSync(credential, "utf8")).toBe("{}")
    } finally {
      await agent?.dispose()
      for (const key of ["XDG_CACHE_HOME", "XDG_STATE_HOME", "ZALY_STATE"] as const) {
        if (previous[key] === undefined) delete process.env[key]
        else process.env[key] = previous[key]
      }
      rmSync(root, { force: true, recursive: true })
    }
  }
)

test.skipIf(process.platform !== "darwin" || process.env.ZALY_TEST_SRT !== "1")(
  "Bash receives grouped sandbox violations without changing enforcement",
  async () => {
    const root = mkdtempSync(join(tmpdir(), "zaly-violation-groups-"))
    const cwd = join(root, "workspace")
    const denied = join(root, "denied")
    let agent: Agent | undefined
    try {
      mkdirSync(cwd)
      mkdirSync(denied)
      const paths = ["cache-one", "cache-two", "cache-three"].map((name) => join(denied, name))
      const command = paths.map((path) => `printf blocked > ${JSON.stringify(path)}`).join("\n")
      agent = await loadAgent({
        cwd,
        permissions: { preset: "readonly" },
        tools: [bashTool],
        model: mockModel(callThenStop("bash", { command })),
      })
      await runWithTimeout(agent, 5000)
      const result = lastToolPart(agent)
      const meta = result?.meta as BashToolMeta | undefined
      expect(meta?.code).not.toBe(0)
      const grouped = meta?.violations?.find(({ line }) => line.endsWith(`${denied}/ — 3 files`))
      expect(grouped).toBeDefined()
      expect(
        toParts(result?.content ?? "").some(
          (part) =>
            part.type === "meta" &&
            part.tag === "sandbox-violations" &&
            typeof part.data === "string" &&
            part.data.includes(grouped!.line)
        )
      ).toBe(true)
      for (const path of paths) expect(existsSync(path)).toBe(false)
    } finally {
      await agent?.dispose()
      rmSync(root, { force: true, recursive: true })
    }
  }
)

test.skipIf(process.platform === "win32" || process.env.ZALY_TEST_SRT !== "1")(
  "Unix sockets work while filesystem socket creation still respects write rules",
  async () => {
    const root = mkdtempSync(join(tmpdir(), "zaly-unix-"))
    const cwd = join(root, "workspace")
    const allowed = join(cwd, "allowed")
    const denied = join(cwd, "denied")
    let agent: Agent | undefined
    try {
      mkdirSync(allowed, { recursive: true })
      mkdirSync(denied)
      const script = `
const net = require('node:net');
(async () => {
  const path = ${JSON.stringify(join(allowed, "agent.sock"))};
  const server = net.createServer(socket => socket.on('data', () => socket.end('pong')));
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(path, resolve);
  });
  const response = await new Promise((resolve, reject) => {
    let data = '';
    const client = net.createConnection(path, () => client.write('ping'));
    client.on('data', chunk => { data += chunk; });
    client.once('end', () => resolve(data));
    client.once('error', reject);
  });
  if (response !== 'pong') throw new Error('Socket round-trip failed');
  await new Promise((resolve, reject) => {
    const blocked = net.createServer();
    blocked.once('error', error => {
      if (['EACCES', 'EROFS'].includes(error.code)) resolve();
      else reject(error);
    });
    blocked.listen(${JSON.stringify(join(denied, "blocked.sock"))}, () => {
      blocked.close(() => reject(new Error('Socket was created in a denied directory')));
    });
  });
  await new Promise(resolve => server.close(resolve));
  console.log('unix-socket-ok');
})().catch(error => { console.error(error); process.exit(1); });`
      const command = await shellQuote([which("node")!, "-e", script])
      agent = await loadAgent({
        cwd,
        permissions: {
          preset: "readonly",
          network: { deny: ["*"] },
          write: { allow: [allowed], deny: [denied] },
        },
        tools: [bashTool],
        model: mockModel(callThenStop("bash", { command })),
      })
      await runWithTimeout(agent, 5000)
      const result = lastToolPart(agent)
      expect(justText(result?.content ?? "")).toContain("unix-socket-ok")
      expect(result?.meta).toMatchObject({ code: 0 })
      expect(existsSync(join(denied, "blocked.sock"))).toBe(false)
    } finally {
      await agent?.dispose()
      rmSync(root, { force: true, recursive: true })
    }
  }
)

test.skipIf(process.platform === "win32" || process.env.ZALY_TEST_SRT !== "1")(
  "permissive Bash reuses host temporary files across runs and preserves explicit denies",
  async () => {
    const root = realpathSync(mkdtempSync(join(tmpdir(), "zaly-bash-shared-temp-")))
    const cwd = join(root, "workspace")
    const temp = join(root, "temp")
    const denied = join(temp, "private.txt")
    const direct = join("/tmp", `${root.split("/").at(-1)}.txt`)
    let agent: Agent | undefined
    try {
      mkdirSync(cwd)
      mkdirSync(temp)
      writeFileSync(denied, "protected")
      const first = `printf kept > "$TMPDIR/kept.txt"; printf direct > ${await shellQuote([direct])}; printf '%s' "$TMPDIR"`
      const second = [
        'cat "$TMPDIR/kept.txt"',
        `cat ${await shellQuote([direct])}`,
        `if printf forbidden > ${await shellQuote([denied])}; then exit 90; fi`,
      ].join("\n")
      agent = await loadAgent({
        cwd,
        env: { ...process.env, TMPDIR: temp },
        permissions: { preset: "permissive", write: { deny: [denied] } },
        tools: [bashTool],
        model: mockModel([
          ...callThenStop("bash", { command: first }, "temp-first"),
          ...callThenStop("bash", { command: second }, "temp-second"),
        ]),
      })
      await runWithTimeout(agent, 5000)
      expect(lastToolPart(agent)).toMatchObject({ meta: { code: 0 } })
      expect(justText(lastToolPart(agent)?.content ?? "")).toContain(temp)
      expect(readFileSync(join(temp, "kept.txt"), "utf8")).toBe("kept")
      expect(readFileSync(direct, "utf8")).toBe("direct")
      await runWithTimeout(agent, 5000)
      expect(lastToolPart(agent)).toMatchObject({ meta: { code: 0 } })
      expect(justText(lastToolPart(agent)?.content ?? "")).toContain("keptdirect")
      expect(readFileSync(denied, "utf8")).toBe("protected")
      await agent.dispose()
      agent = undefined
      expect(readFileSync(join(temp, "kept.txt"), "utf8")).toBe("kept")
    } finally {
      await agent?.dispose()
      rmSync(direct, { force: true })
      rmSync(root, { force: true, recursive: true })
    }
  }
)

test.skipIf(process.platform === "win32" || process.env.ZALY_TEST_SRT !== "1")(
  "readonly tools can read session artifacts without special grants or Bash writes",
  async () => {
    // Put the session under home, outside cwd and the public temp mounts, so
    // this verifies home/session reads need no allow-back masks or special grants.
    const sessionDir = realpathSync(mkdtempSync(join(homedir(), ".zaly-session-access-")))
    const cwd = realpathSync(mkdtempSync(join(tmpdir(), "zaly-session-workspace-")))
    const artifact = join(sessionDir, "bash/output.log")
    let agent: Agent | undefined
    try {
      mkdirSync(join(sessionDir, "bash"))
      writeFileSync(artifact, "session-output-marker")
      const command = [
        `cat ${await shellQuote([artifact])}`,
        `if printf forbidden > ${await shellQuote([artifact])}; then exit 90; fi`,
      ].join("\n")
      agent = await loadAgent({
        cwd,
        session: { dir: sessionDir },
        permissions: { preset: "readonly", read: { allow: ["."] } },
        tools: [readTool, bashTool],
        model: mockModel([
          ...callThenStop("read", { path: artifact }, "read-artifact"),
          ...callThenStop("bash", { command }, "cat-artifact"),
        ]),
      })
      await runWithTimeout(agent, 5000)
      expect(lastToolPart(agent)?.isError).not.toBe(true)
      expect(justText(lastToolPart(agent)?.content ?? "")).toContain("session-output-marker")
      await runWithTimeout(agent, 5000)
      expect(lastToolPart(agent)).toMatchObject({ meta: { code: 0 } })
      expect(justText(lastToolPart(agent)?.content ?? "")).toContain("session-output-marker")
      expect(readFileSync(artifact, "utf8")).toBe("session-output-marker")
    } finally {
      await agent?.dispose()
      rmSync(sessionDir, { force: true, recursive: true })
      rmSync(cwd, { force: true, recursive: true })
    }
  }
)
