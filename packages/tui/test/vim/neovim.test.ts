import type { RoutedKey } from "../../src/input/router.ts"
import type { NeovimCase, NeovimFixture } from "./fixtures/neovim-cases.ts"

import { readFileSync } from "node:fs"
import { expect, test } from "vitest"
import { graphemes, TextBuffer } from "../../src/input/buffer.ts"
import { insertNewline, insertTab } from "../../src/input/edit.ts"
import { BufferView } from "../../src/input/view.ts"
import { Vim, vimKeys } from "../../src/vim/vim.ts"
import { neovimCases } from "./fixtures/neovim-cases.ts"

const fixture = JSON.parse(
  readFileSync(new URL("fixtures/neovim.json", import.meta.url), "utf8")
) as NeovimFixture
const registers = ['"', "a"]

async function replay(c: NeovimCase) {
  const buffer = new TextBuffer({ text: c.text, cursor: c.cursor })
  const view = new BufferView(buffer, {
    tabWidth: c.options?.tabstop ?? Number(fixture.neovim.options.tabstop),
    ...(c.layout ? { width: c.layout.width } : {}),
  })
  const vim = new Vim({
    opt: {
      autoindent: c.options?.autoindent ?? Boolean(fixture.neovim.options.autoindent),
      initialmode: "normal",
      linebreak: false,
      tabwidth: c.options?.tabstop ?? Number(fixture.neovim.options.tabstop),
      shiftwidth: c.options?.shiftwidth ?? Number(fixture.neovim.options.shiftwidth),
      expandtab: c.options?.expandtab ?? Boolean(fixture.neovim.options.expandtab),
      shiftround: c.options?.shiftround ?? Boolean(fixture.neovim.options.shiftround),
      joinspaces: c.options?.joinspaces ?? Boolean(fixture.neovim.options.joinspaces),
    },
  })
  const controller = vim.controller()
  controller.focus!(view)
  function send(keys: string) {
    for (const token of vimKeys(keys)) {
      const event: RoutedKey = {
        alt: token.startsWith("alt-"),
        ctrl: token.startsWith("ctrl-"),
        meta: token.startsWith("meta-"),
        shift: token.startsWith("shift-"),
        name: token,
        pattern: token,
        text: [...graphemes.segment(token)].length === 1 ? token : undefined,
        stopped: false,
        stop() {
          this.stopped = true
        },
      }
      controller.capture!(event, view)
      // Standalone replay has no Input widget to dispatch these ordinary editing actions.
      if (!event.stopped && vim.mode === "insert") {
        if (token === "enter" || token === "ctrl-j" || token === "\n") {
          insertNewline(view)
          event.stop()
        } else if (token === "tab") {
          insertTab(view)
          event.stop()
        } else if (token === "backspace") {
          buffer.deleteBack()
          event.stop()
        } else if (token === "left") {
          buffer.moveLeft()
          event.stop()
        } else if (token === "right") {
          buffer.moveRight()
          event.stop()
        }
      }
      if (!event.stopped) controller.key(event, view)
    }
  }
  try {
    const seed: NonNullable<NeovimCase["seed"]> = c.seed
      ? { ...c.seed, '"': c.seed['"'] ?? { text: "", linewise: false } }
      : {}
    for (const [name, value] of Object.entries(seed)) {
      const off = vim.map("q", (ctx) => {
        ctx.yank(value)
      })
      send(`"${name}q`)
      off()
    }
    const states = []
    for (const keys of c.keys) {
      send(keys)
      await vim.waitForIdle()
      const values = await Promise.all(
        registers.map(async (name) => {
          const value = await vim.getRegister(name)
          return [name, { text: value?.text ?? "", linewise: value?.linewise ?? false }] as const
        })
      )
      states.push({
        text: buffer.text,
        cursor: buffer.cursor,
        mode: vim.mode,
        ...(buffer.selection ? { selection: { ...buffer.selection } } : {}),
        ...(c.layout
          ? { viewport: { top: view.viewportTop, width: c.layout.width, height: c.layout.height } }
          : {}),
        registers: Object.fromEntries(values),
      })
    }
    return states
  } finally {
    controller.detach!(view)
    buffer.remove()
  }
}

test("Neovim fixtures cover every declared case and checkpoint", () => {
  expect(Object.keys(fixture.cases).toSorted()).toEqual(neovimCases.map((c) => c.name).toSorted())
  for (const c of neovimCases) {
    const saved = fixture.cases[c.name]!
    expect(saved.input, `Regenerate the Neovim fixture for "${c.name}"`).toEqual({
      text: c.text,
      cursor: c.cursor,
      keys: c.keys,
      ...(c.options ? { options: c.options } : {}),
      ...(c.seed ? { seed: c.seed } : {}),
      ...(c.layout ? { layout: c.layout } : {}),
    })
    expect(saved.states).toHaveLength(c.keys.length)
  }
})

for (const c of neovimCases) {
  test(`${c.gap ? `[known gap: ${c.gap}]` : "[Neovim parity]"} ${c.name}`, async () => {
    const actual = await replay(c)
    const expected = fixture.cases[c.name]!.states
    if (c.gap) {
      expect(actual, `Now matches Neovim: remove the gap annotation for "${c.name}"`).not.toEqual(
        expected
      )
    } else expect(actual).toEqual(expected)
  })
}
