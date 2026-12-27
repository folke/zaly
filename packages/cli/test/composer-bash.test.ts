import type { Message } from "@zaly/ai"
import type { App } from "../src/app/app.ts"

import { defaultSettings } from "@zaly/config"
import { expect, test, vi } from "vitest"
import { createComposer } from "../src/app/composer.ts"
import { toolAppFixture } from "./helpers/tool-app.ts"

async function setup() {
  const messages: [Message<"system">, Message<"assistant">, Message<"tool">] = [
    { role: "system", content: "automatic tool execution" },
    {
      role: "assistant",
      content: [{ type: "tool-call", id: "bash-call", name: "bash", params: { command: "test" } }],
    },
    {
      role: "tool",
      content: [
        {
          type: "tool-result",
          id: "bash-call",
          name: "bash",
          content: [{ type: "text", text: "output" }],
          isError: false,
        },
      ],
    },
  ]
  const send = vi.fn()
  const waitIdle = vi.fn(async () => "idle")
  const useTool = vi.fn(async () => ({ messages }))
  const addCustom = vi.fn(async () => "composer-node")
  const append = vi.fn()
  const cwd = "/active-workspace"
  const fixture = toolAppFixture()
  const app = {
    ...fixture,
    $: { ...fixture.$, vim: { ...defaultSettings.vim } },
    agent: { ctx: { cwd }, send, session: { addCustom }, useTool, waitIdle },
    config: { on: vi.fn(), state: { $: { inputHistory: [] } }, paths: { cwd: process.cwd() } },
    renderer: { terminal: { rows: 30 }, stream: { append, scrollBottom: vi.fn(async () => {}) } },
  } as unknown as App
  const composer = await createComposer(app)
  Object.assign(app, { composer })
  const input = composer.ui
  return { addCustom, append, composer, cwd, input, messages, send, useTool, waitIdle }
}

const commands = [
  "printf first",
  "printf first\nprintf second",
  "cat <<'EOF'\nfirst\nsecond\nEOF",
  "printf '%s' \\\n  first",
]

for (const prefix of ["!", "!!"]) {
  test.each(commands)(`${prefix} submits the complete command %j`, async (command) => {
    const h = await setup()
    try {
      await h.composer.submit({ value: `${prefix}${command}`, attachments: [] })
      expect(h.useTool).toHaveBeenCalledOnce()
      expect(h.useTool).toHaveBeenCalledWith(
        "bash",
        { command },
        "Bash command from the previous user message was executed automatically",
        { sandbox: false }
      )
      if (prefix === "!!") {
        expect(h.send).not.toHaveBeenCalled()
        expect(h.waitIdle).not.toHaveBeenCalled()
        expect(h.addCustom.mock.calls).toEqual([
          [{ data: { cwd: h.cwd, messages: h.messages.slice(1) }, kind: "composer:messages" }],
        ])
        expect(h.messages[0].role).toBe("system")
      } else {
        expect(h.send).toHaveBeenCalledOnce()
        expect(h.send).toHaveBeenCalledWith([
          { role: "user", kind: "user-bash", content: `${prefix}${command}` },
          ...h.messages,
        ])
        expect(h.waitIdle).toHaveBeenCalledOnce()
        expect(h.addCustom).not.toHaveBeenCalled()
      }
      expect(h.append).not.toHaveBeenCalled()
    } finally {
      h.input.unmount()
    }
  })
}

test("whitespace around a transient prefix preserves multiline shell input", async () => {
  const h = await setup()
  try {
    await h.composer.submit({ value: "  !!  echo first\necho second", attachments: [] })
    expect(h.useTool).toHaveBeenCalledWith(
      "bash",
      { command: "echo first\necho second" },
      expect.any(String),
      { sandbox: false }
    )
    expect(h.send).not.toHaveBeenCalled()
    expect(h.addCustom).toHaveBeenCalledOnce()
    expect(h.append).not.toHaveBeenCalled()
  } finally {
    h.input.unmount()
  }
})

test("ordinary multiline messages still go to the agent without executing Bash", async () => {
  const h = await setup()
  try {
    await h.composer.submit({ value: "ordinary\nmessage", attachments: [] })
    expect(h.useTool).not.toHaveBeenCalled()
    expect(h.send).toHaveBeenCalledWith([{ role: "user", content: "ordinary\nmessage" }])
    expect(h.addCustom).not.toHaveBeenCalled()
    expect(h.append).not.toHaveBeenCalled()
  } finally {
    h.input.unmount()
  }
})
