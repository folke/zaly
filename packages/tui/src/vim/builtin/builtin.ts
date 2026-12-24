import type { Vim } from "../vim.ts"

import { lineRange } from "../positions.ts"
import { motion, object } from "./adapters.ts"
import { lowerCase, upperCase, toggleCase, tilde, caseLine } from "./case.ts"
import { characterFind, repeatFind } from "./find.ts"
import { redo } from "./history.ts"
import { indentLeft, indentRight } from "./indent.ts"
import { join } from "./join.ts"
import { matchPercent } from "./match.ts"
import { motions, nextWord, previousWordEnd, lineBoundary } from "./motions.ts"
import { textObjects, innerWord } from "./objects.ts"
import { change, deleteText, yank } from "./operators.ts"
import { paragraphMotion, paragraphObject } from "./paragraph.ts"
import { replaceCharacter } from "./replace.ts"
import { sentenceMotion, sentenceObject } from "./sentence.ts"

/** Built-ins use exactly the same function/result mapping API as user mappings. */
export function registerDefaults(vim: Vim): void {
  const movement = ["n", "v", "o"] as const
  for (const [keys, name] of Object.entries({
    " ": "right",
    $: "lineEnd",
    "0": "lineStart",
    "<backspace>": "left",
    "<down>": "down",
    "<left>": "left",
    "<right>": "right",
    "<up>": "up",
    B: "bigWordBack",
    E: "bigWordEnd",
    G: "lastLine",
    W: "bigWordForward",
    "^": "firstNonblank",
    b: "wordBack",
    e: "wordEnd",
    gg: "firstLine",
    gj: "screenDown",
    gk: "screenUp",
    h: "left",
    j: "down",
    k: "up",
    l: "right",
    w: "wordForward",
  }))
    vim.map(keys, name === "wordForward" ? nextWord : motion(motions[name]), { mode: movement })
  vim.map("ge", (ctx) => previousWordEnd(ctx), { mode: movement })
  vim.map("gE", (ctx) => previousWordEnd(ctx, true), { mode: movement })
  for (const [keys, step] of [
    ["+", "next"],
    ["-", "previous"],
    ["_", "first"],
    ["g_", "last"],
  ] as const)
    vim.map(keys, (ctx) => lineBoundary(ctx, step), { mode: movement })
  vim.map(
    "|",
    (ctx) => {
      const target = ctx.view.logicalMotion(ctx.offset, 0, ctx.count - 1)
      return { ...target, position: ctx.buf.positionAt(target.position) }
    },
    { mode: movement }
  )
  vim.map("{", (ctx) => paragraphMotion(ctx, -1), { mode: movement })
  vim.map("}", (ctx) => paragraphMotion(ctx, 1), { mode: movement })
  for (const [keys, around] of [
    ["ip", false],
    ["ap", true],
  ] as const) {
    vim.map(
      keys,
      (ctx) => {
        const range = paragraphObject(ctx, around)
        return range ? { range } : undefined
      },
      { mode: ["v", "o"] }
    )
  }
  for (const keys of ["f", "F", "t", "T"] as const)
    vim.map(
      keys,
      (ctx) =>
        characterFind(ctx, keys === "f" || keys === "t" ? 1 : -1, keys === "t" || keys === "T"),
      { mode: movement }
    )
  vim.map(";", (ctx) => repeatFind(ctx), { mode: movement })
  vim.map(",", (ctx) => repeatFind(ctx, true), { mode: movement })
  vim.map("r", replaceCharacter, { mode: ["n", "v"] })
  for (const [keys, op, desc] of [
    ["c", change, "Change"],
    ["d", deleteText, "Delete"],
    ["y", yank, "Yank"],
    [">", indentRight, "Indent"],
    ["<lt>", indentLeft, "Unindent"],
    ["gu", lowerCase, "Lowercase"],
    ["gU", upperCase, "Uppercase"],
    ["g~", toggleCase, "Toggle case"],
  ] as const)
    vim.map(keys, (ctx) => ctx.api.operator(ctx.view, op), { desc, mode: movement })
  vim.map("~", tilde, { mode: movement })
  for (const [key, op] of [
    ["u", lowerCase],
    ["U", upperCase],
  ] as const)
    vim.map(
      key,
      (ctx) => {
        if (ctx.mode === "visual") ctx.api.operator(ctx.view, op)
        else return caseLine(ctx, op)
      },
      { mode: ["v", "o"] }
    )
  vim.map("J", (ctx) => join(ctx), { desc: "Join lines", mode: ["n", "v"] })
  vim.map("gJ", (ctx) => join(ctx, false), { desc: "Join without spaces", mode: ["n", "v"] })
  for (const [key, name] of [
    ["w", "Word"],
    ["W", "BigWord"],
    ["(", "Parens"],
    [")", "Parens"],
    ["b", "Parens"],
    ["[", "Brackets"],
    ["]", "Brackets"],
    ["{", "Braces"],
    ["}", "Braces"],
    ["B", "Braces"],
    ['"', "DoubleQuotes"],
    ["'", "SingleQuotes"],
    ["`", "Backticks"],
  ])
    for (const [prefix, kindName] of [
      ["i", "inner"],
      ["a", "around"],
    ])
      vim.map(
        prefix + key,
        kindName + name === "innerWord" ? innerWord : object(textObjects[kindName + name]),
        { mode: ["v", "o"] }
      )
  vim.map("i", (ctx) => ctx.api.setMode(ctx.view, "insert"))
  vim.map("a", (ctx) =>
    ctx.api.setMode(ctx.view, "insert", {
      position: ctx.buf.positionAt(ctx.buf.after(ctx.offset)),
    })
  )
  vim.map("I", (ctx) => {
    const start = lineRange(ctx.buf.text, ctx.offset).start
    ctx.api.setMode(ctx.view, "insert", {
      position: ctx.buf.positionAt(
        start + (ctx.buf.text.slice(start).match(/^[ \t]*/)?.[0].length ?? 0)
      ),
    })
  })
  vim.map("A", (ctx) => {
    const end = lineRange(ctx.buf.text, ctx.offset).end
    ctx.api.setMode(ctx.view, "insert", {
      position: ctx.buf.positionAt(
        end > ctx.offset && ctx.buf.text[end - 1] === "\n" ? end - 1 : end
      ),
    })
  })
  for (const keys of ["o", "O"]) {
    vim.map(
      keys,
      (ctx) => {
        const line = lineRange(ctx.buf.text, ctx.offset)
        const indent = ctx.buf.text.slice(line.start).match(/^[ \t]*/)?.[0] ?? ""
        const below = keys === "o"
        const at = below
          ? line.end - Number(line.end > line.start && ctx.buf.text[line.end - 1] === "\n")
          : line.start
        ctx.api.setMode(ctx.view, "insert", {
          insert: {
            position: ctx.buf.positionAt(at),
            text: below ? `\n${indent}` : `${indent}\n`,
          },
          position: { column: indent.length, line: ctx.cursor.line + Number(below) },
        })
      },
      { desc: keys === "o" ? "Open below" : "Open above" }
    )
  }
  for (const [keys, mapping, desc] of [
    ["D", "d$", "Delete to end of line"],
    ["C", "c$", "Change to end of line"],
    ["X", "dh", "Delete backward"],
    ["s", "cl", "Substitute characters"],
    ["S", "cc", "Substitute lines"],
    ["Y", "y$", "Yank to end of line"],
  ])
    vim.map(keys, mapping, { desc })
  vim.map("(", (ctx) => sentenceMotion(ctx, -1), { mode: movement })
  vim.map(")", (ctx) => sentenceMotion(ctx, 1), { mode: movement })
  for (const [key, around] of [
    ["is", false],
    ["as", true],
  ] as const)
    vim.map(key, (ctx) => ({ range: sentenceObject(ctx, around) }), { mode: ["v", "o"] })
  vim.map("%", matchPercent, { mode: movement })
  vim.map("gv", (ctx) => ctx.api.restoreSelection(ctx.view), { mode: ["n", "v"] })
  for (const key of ["o", "O"])
    vim.map(key, (ctx) => ctx.api.swapSelection(ctx.view), { mode: "v" })
  vim.map("v", (ctx) => ctx.api.setMode(ctx.view, "visual"), { mode: ["n", "v"] })
  vim.map("V", (ctx) => ctx.api.setMode(ctx.view, "visual", { linewise: true }), {
    mode: ["n", "v"],
  })
  vim.map("u", (ctx) => {
    for (let i = 0; i < ctx.count; i++) ctx.buf.undo()
    ctx.api.setMode(ctx.view, "normal")
  })
  vim.map("<ctrl-r>", redo)
  vim.map("p", (ctx) => ctx.api.put(ctx.view), { mode: ["n", "v"] })
  vim.map("P", (ctx) => ctx.api.put(ctx.view, false), { mode: ["n", "v"] })
  vim.map("x", (ctx) => ctx.api.operator(ctx.view, deleteText), { mode: "v" })
  for (const keys of ["zo", "zO"]) {
    vim.map(
      keys,
      (ctx) => {
        const pastes = ctx.buf.objects.flatMap(({ offset, object: { data } }) => {
          if (
            (keys === "zo" && offset !== ctx.offset) ||
            !data ||
            typeof data !== "object" ||
            !("type" in data) ||
            data.type !== "paste" ||
            !("text" in data) ||
            typeof data.text !== "string"
          )
            return []
          return [{ offset, text: data.text }]
        })
        if (!pastes.length) return
        let cursor = ctx.offset
        ctx.buf.transaction(() => {
          for (const { offset, text } of pastes.toReversed()) {
            ctx.buf.setRange(offset, offset + 1, text)
            if (offset < ctx.offset) cursor += text.length - 1
          }
          ctx.buf.cursor = cursor
        })
        ctx.api.setMode(ctx.view, "normal")
      },
      { desc: keys === "zo" ? "Expand pasted text" : "Expand all pasted text" }
    )
  }
  vim.map("x", "dl")
  vim.map(".", (ctx) => ctx.api.repeat(ctx.view))
  vim.map("<esc>", (ctx) => ctx.api.setMode(ctx.view, "normal"), { mode: ["i", "v", "o"] })
  vim.map("<ctrl-[>", "<esc>", { mode: ["i", "v", "o"] })
}
