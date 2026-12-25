import { afterEach, expect, test } from "vitest"
import { TextBuffer, graphemes } from "../../src/input/buffer.ts"
import { BufferView } from "../../src/input/view.ts"
import { Vim, registerExtras, vimKeys } from "../../src/vim/index.ts"

const buffers: TextBuffer[] = []
afterEach(() => {
  for (const buffer of buffers.splice(0)) buffer.remove()
})
function setup(text: string, cursor: number, extras = true) {
  const buffer = new TextBuffer({ cursor, text })
  buffers.push(buffer)
  const vim = new Vim({ opt: { initialMode: "normal" } })
  if (extras) registerExtras(vim)
  const view = new BufferView(buffer)
  const controller = vim.controller()
  controller.focus!(view)
  const send = (keys: string) => {
    for (const token of vimKeys(keys)) {
      const key = {
        alt: false,
        ctrl: false,
        meta: false,
        shift: false,
        name: token,
        pattern: token,
        text: [...graphemes.segment(token)].length === 1 ? token : undefined,
        stopped: false,
        stop() {
          this.stopped = true
        },
      }
      controller.capture!(key, view)
      if (!key.stopped) controller.key(key, view)
    }
  }
  return { buffer, vim, view, send }
}

test.each([
  ["yib", " a {bb} "],
  ["yab", "( a {bb} )"],
  ["2yib", "( a {bb} )"],
  ["y2ab", "[( a {bb} )]"],
] as const)(
  "combined brackets %s grow across delimiter types and retain padding",
  async (keys, text) => {
    const h = setup("[( a {bb} )]", 3)
    h.send(keys)
    expect(await h.vim.getRegister()).toMatchObject({ text, linewise: false })
    expect(h.buffer.cursor).toBe(3)
  }
)

test.each([
  ["yiq", "  aa  "],
  ["yaq", "'  aa  '"],
  ["2yiq", " bb "],
  ["y2aq", '" bb "'],
  ["3yiq", "cc"],
] as const)("combined quotes %s count forward across quote types", async (keys, text) => {
  const h = setup("'  aa  ' \" bb \" `cc`", 4)
  h.send(keys)
  expect(await h.vim.getRegister()).toMatchObject({ text, linewise: false })
  expect(h.buffer.cursor).toBe(4)
})

test("combined quotes grow through differently quoted nested pairs", async () => {
  const h = setup("\"outer 'inner' end\"", 9)
  h.send("yiq")
  expect(await h.vim.getRegister()).toMatchObject({ text: "inner" })
  h.send("2yiq")
  expect(await h.vim.getRegister()).toMatchObject({ text: "outer 'inner' end" })
})

test("b excludes angle brackets and falls forward to a supported pair", async () => {
  const h = setup("<one> then [two]", 2)
  h.send("yib")
  expect(await h.vim.getRegister()).toMatchObject({ text: "two" })
})

test.each([
  ["yib", "text then ( one )", " one "],
  ["yiq", "text then ` one `", " one "],
] as const)("%s searches forward when no pair covers the caret", async (keys, source, text) => {
  const h = setup(source, 0)
  h.send(keys)
  expect(await h.vim.getRegister()).toMatchObject({ text })
})

test("reference-line matches take precedence over a multiline covering pair", async () => {
  const h = setup("(outer\n before [inner] after\nend)", 9)
  h.send("yib")
  expect(await h.vim.getRegister()).toMatchObject({ text: "inner" })
})

test("combined bracket and quote pairs support multiline content", async () => {
  const bracket = setup("( one\n two )", 5)
  bracket.send("yib")
  expect(await bracket.vim.getRegister()).toMatchObject({ text: " one\n two " })
  const quote = setup('" one\n two "', 5)
  quote.send("yiq")
  expect(await quote.vim.getRegister()).toMatchObject({ text: " one\n two " })
})

test("quote scanning ignores escaped quotes", async () => {
  const h = setup(String.raw`"a \"b\" c" 'next'`, 5)
  h.send("yiq")
  expect(await h.vim.getRegister()).toMatchObject({ text: String.raw`a \"b\" c` })
  h.send("2yiq")
  expect(await h.vim.getRegister()).toMatchObject({ text: "next" })
})

test.each(["q", "b"])("missing %s targets do not edit or create undo entries", (key) => {
  const h = setup("plain text", 2)
  h.send(`di${key}`)
  expect(h.buffer.text).toBe("plain text")
  expect(h.buffer.cursor).toBe(2)
  expect(h.vim.mode).toBe("normal")
  expect(h.buffer.saveHistory().undo).toHaveLength(0)
})

test("empty objects remain valid change targets", () => {
  const h = setup("'' ()", 0)
  h.send("ciqone<esc>")
  expect(h.buffer.text).toBe("'one' ()")
  h.buffer.cursor = 7
  h.send("cibtwo<esc>")
  expect(h.buffer.text).toBe("'one' (two)")
})

test("Visual object selections grow without trimming inner whitespace", async () => {
  const h = setup("[( one )]", 4)
  h.send("vib")
  expect(h.buffer.selection).toEqual({ anchor: 2, head: 7 })
  h.send("ib")
  expect(h.buffer.selection).toEqual({ anchor: 1, head: 8 })
  h.send("y")
  expect(await h.vim.getRegister()).toMatchObject({ text: "( one )" })
})

test("Visual quote selections advance to the next quote type", async () => {
  const h = setup("'one' \"two\"", 2)
  h.send("viqiqy")
  expect(await h.vim.getRegister()).toMatchObject({ text: "two" })
})

test("combined objects repeat semantically and undo as one edit", () => {
  const h = setup("(one) [two] {three}", 2)
  h.send("cibX<esc>")
  h.buffer.cursor = h.buffer.text.indexOf("two")
  h.send(".")
  expect(h.buffer.text).toBe("(X) [X] {three}")
  h.send("u")
  expect(h.buffer.text).toBe("(X) [two] {three}")
})

test("count exhaustion does not fall back to a smaller object", () => {
  const h = setup("(one)", 2)
  h.send("2dib")
  expect(h.buffer.text).toBe("(one)")
  expect(h.buffer.saveHistory().undo).toHaveLength(0)
})

test("combined aliases are extras-only and cleanup restores the standard b alias", async () => {
  const h = setup("([one])", 3, false)
  h.send("yib")
  expect(await h.vim.getRegister()).toMatchObject({ text: "[one]" })
  const off = registerExtras(h.vim)
  h.send("yib")
  expect(await h.vim.getRegister()).toMatchObject({ text: "one" })
  off()
  h.send("yib")
  expect(await h.vim.getRegister()).toMatchObject({ text: "[one]" })
  expect(h.vim.maps.some((map) => map.keys === "iq")).toBe(false)
})

test("combined objects ignore escaped bracket delimiters", async () => {
  const h = setup(String.raw`before \(ignored\) [valid]`, 2)
  h.send("yib")
  expect(await h.vim.getRegister()).toMatchObject({ text: "valid" })
})

test.each(["b", "q"])("empty Visual i%s does not select a delimiter", (key) => {
  const h = setup(key === "b" ? "()" : "''", 0)
  h.send("v")
  const before = h.buffer.snapshot()
  h.send(`i${key}`)
  expect(h.buffer.snapshot()).toEqual(before)
})

test("backward Visual object selection becomes the complete forward object", async () => {
  const h = setup("( one )", 4)
  h.send("vhhib")
  expect(h.buffer.selection).toEqual({ anchor: 1, head: 6 })
  h.send("y")
  expect(await h.vim.getRegister()).toMatchObject({ text: " one " })
})

test("text objects preserve attachment payloads and never parse their labels", async () => {
  const h = setup("() [later]", 1)
  const data = { type: "image", path: "/tmp/['not delimiters'].png" }
  const object = h.buffer.insertObject(data)
  h.buffer.cursor = 1
  h.send("yib")
  const register = await h.vim.getRegister()
  expect(register?.fragment?.lines.flat()).toEqual([{ data, id: object.id, type: "object" }])
  expect(h.buffer.objects[0].object.id).toBe(object.id)
  h.send("cibX<esc>")
  expect(h.buffer.text).toBe("(X) [later]")
  h.send("u")
  expect(h.buffer.objects[0].object.id).toBe(object.id)
  expect(h.buffer.objects[0].object.data).toBe(data)
})

test("angle objects preserve rich attachment identities in the clean builtin path", async () => {
  const h = setup("<>", 1, false)
  const data = { type: "image", path: "/tmp/image.png" }
  const object = h.buffer.insertObject(data)
  h.buffer.cursor = 1
  h.send("yi>")
  const register = await h.vim.getRegister()
  expect(register?.fragment?.lines.flat()).toEqual([{ data, id: object.id, type: "object" }])
  h.buffer.cursor = 1
  h.send("di<lt>")
  expect(h.buffer.text).toBe("<>")
  h.send("u")
  expect(h.buffer.objects[0].object.id).toBe(object.id)
})

test("search does not reach beyond the 50-line neighborhood", () => {
  const h = setup(`${"plain\n".repeat(51)}(target)`, 0)
  h.send("dib")
  expect(h.buffer.text.endsWith("(target)")).toBe(true)
  expect(h.buffer.saveHistory().undo).toHaveLength(0)
})

test("counted searches advance the neighborhood with each selected pair", async () => {
  const h = setup(`'one'\n${"plain\n".repeat(40)}\`two\`\n${"plain\n".repeat(40)}"three"`, 2)
  h.send("3yiq")
  expect(await h.vim.getRegister()).toMatchObject({ text: "three" })
})
