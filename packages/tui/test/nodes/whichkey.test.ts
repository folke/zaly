import { stripAnsi, stripTextAnchors } from "@zaly/shared/ansi"
import { expect, test } from "vitest"
import { createCtx } from "../../src/core/ctx.ts"
import { defaultInputController } from "../../src/input/controller.ts"
import { Vim } from "../../src/vim/index.ts"
import { input } from "../../src/widgets/input.ts"
import { select } from "../../src/widgets/select.ts"
import { whichKey } from "../../src/widgets/whichkey.ts"
import { mockMountCtx } from "../renderer/mock.ts"

test("which-key follows focused Input mode and focus changes even while listing a bound select", async () => {
  const mount = mockMountCtx("ui")
  const vim = new Vim()
  const field = input({ controller: vim.controller() }).mount(mount)
  const plain = input().mount(mount)
  const list = select({ items: [{ text: "one" }] })
    .bind(field)
    .mount(mount)
  mount.actions.register({
    "select.next": { desc: "Next item", keys: ["down"], normal: ["j"], insert: ["<Down>"] },
  })
  const hint = whichKey({ node: list, filter: () => true }).mount(mount)
  const render = createCtx({ width: 80 })
  const output = async () => {
    const rows = await hint.render(render)
    return rows.map((row) => stripTextAnchors(stripAnsi(row))).join("\n")
  }
  try {
    field.focus()
    expect(await output()).toContain("<j>")
    vim.api.setMode(field.view, "insert")
    expect(await output()).not.toContain("<j>")
    expect(await output()).toContain("<Down>")
    expect(await output()).not.toContain("<<Down>>")
    vim.api.setMode(field.view, "normal")
    expect(await output()).toContain("<j>")
    plain.focus()
    expect(await output()).not.toContain("<j>")
    field.focus()
    expect(await output()).toContain("<j>")
    field.controller = defaultInputController
    expect(await output()).not.toContain("<j>")
  } finally {
    hint.unmount()
    list.unmount()
    field.unmount()
    plain.unmount()
    field.buffer.remove()
    plain.buffer.remove()
  }
})
