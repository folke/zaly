import type { StreamEvent } from "@zaly/ai"
import type { Agent } from "../src/agent.ts"

import { defineTool, justText } from "@zaly/ai"
import { stripAnsi } from "@zaly/shared/ansi"
import { shellQuote } from "@zaly/shared/shell"
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs"
import { tmpdir } from "node:os"
import { join } from "pathe"
import { Type } from "typebox"
import { describe, expect, test, vi } from "vitest"
import { bashTool } from "../src/tools/bash.ts"
import { findTool } from "../src/tools/find.ts"
import { grepTool } from "../src/tools/grep.ts"
import { loadAgent, mockModel } from "./helpers.ts"

/** Two-script model: turn 1 calls the named tool, turn 2 stops naturally. */
const callThenStop = (toolName: string, params = {}): StreamEvent[][] => [
  [
    { id: "c1", name: toolName, params, type: "tool-call" },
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

  test("strict Bash does not fall back to an unrestricted shell", async () => {
    const agent = await loadAgent({
      model: mockModel(callThenStop("bash", { command: "echo must-not-run" })),
      permissions: { preset: "strict" },
      tools: [bashTool],
    })
    await runWithTimeout(agent)
    expect(lastToolPart(agent)?.error?.code).toBe("PERMISSION_DENIED")
  })

  test.skipIf(process.env.ZALY_TEST_SRT !== "1")(
    "Bash uses the SRT API for workspace isolation",
    async () => {
      const root = realpathSync(mkdtempSync(join(tmpdir(), "zaly-bash-sandbox-")))
      const cwd = join(root, "workspace")
      const outside = join(root, "outside.txt")
      const blocked = join(root, "not-created.txt")
      try {
        mkdirSync(cwd)
        writeFileSync(outside, "outside-marker")
        writeFileSync(join(cwd, "private.txt"), "private-marker")
        const command = [
          "printf workspace-ok > local.txt && cat local.txt",
          "cat private.txt",
          `cat ${await shellQuote([outside])}`,
          `touch ${await shellQuote([blocked])}`,
        ].join("; ")
        const agent = await loadAgent({
          cwd,
          model: mockModel(callThenStop("bash", { command })),
          permissions: { preset: "permissive", read: { deny: ["private.txt", outside] } },
          tools: [bashTool],
        })
        await runWithTimeout(agent, 5000)
        const part = lastToolPart(agent)
        if (process.platform === "linux") {
          expect(part?.meta).toMatchObject({
            violations: expect.arrayContaining([
              expect.objectContaining({ line: expect.stringContaining(blocked) }),
            ]),
          })
        }
        const text = stripAnsi(justText(part?.content ?? ""))
        expect(text).toContain("workspace-ok")
        expect(text).not.toContain("outside-marker")
        expect(text).not.toContain("private-marker")
        expect(existsSync(blocked)).toBe(false)
      } finally {
        rmSync(root, { force: true, recursive: true })
      }
    }
  )

  test("find with default permissions commits a tool result and stops", async () => {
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
  test.each([findTool, grepTool])(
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

  test.each([findTool, grepTool])(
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

  test.each([findTool, grepTool])("$name rejects an explicitly denied file", async (tool) => {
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

  test.each([findTool, grepTool])(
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

describe("missing file grant confirmation", () => {
  test.each([
    { preset: "permissive", approve: undefined, runs: false },
    { preset: "permissive", approve: false, runs: false },
    { preset: "permissive", approve: true, runs: true },
    { preset: "yolo", approve: undefined, runs: true },
  ] as const)("$preset with approval=$approve runs=$runs", async ({ preset, approve, runs }) => {
    for (const scope of ["read", "write"] as const) {
      let toolRan = false
      const seen: { scope: string; input: string; reason: string }[] = []
      const tool = defineTool({
        name: "sensitive",
        parallel: true,
        params: Type.Object({}),
        async preflight(_args, ctx) {
          await ctx.permissions?.[scope]("/workspace/.env")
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
      expect(toolRan).toBe(runs)
      if (!runs) expect(lastToolPart(agent)?.error?.code).toBe("PERMISSION_DENIED")
      if (approve !== undefined)
        expect(seen).toEqual([
          {
            scope,
            input: "/workspace/.env",
            reason: `/workspace/.env: no ${scope} grant`,
          },
        ])
    }
  })
})
