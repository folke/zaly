import { afterEach, expect, test } from "vitest"
import { TextBuffer } from "../../src/input/buffer.ts"
import { BufferView } from "../../src/input/view.ts"
import { Vim, defaultVimOpt, registerExtras } from "../../src/vim/index.ts"

const buffers: TextBuffer[] = []
afterEach(() => {
  for (const buffer of buffers.splice(0)) buffer.remove()
})
function view() {
  const buffer = new TextBuffer("one two")
  buffers.push(buffer)
  return new BufferView(buffer)
}

test("opt contains serializable defaults and is separate from clipboard capabilities", () => {
  const vim = new Vim()
  expect(vim.opt).toEqual({
    autoindent: true,
    clipboard: "",
    expandtab: false,
    initialmode: "normal",
    joinspaces: false,
    leader: "\\",
    linebreak: false,
    shiftround: false,
    shiftwidth: 8,
    tabwidth: 8,
    timeoutlen: 1000,
    wrap: true,
  })
  expect(vim.opt).toEqual(defaultVimOpt)
  expect(vim.controller().cursorStyle).toBe("block")
  expect(vim.opt.clipboard).toBe("")
  expect(vim.opt.wrap).toBe(true)
  expect(vim.opt.linebreak).toBe(false)
  // oxlint-disable-next-line unicorn/prefer-structured-clone -- Verify JSON serialization, not cloning a reactive proxy.
  expect(JSON.parse(JSON.stringify(vim.opt))).toEqual(defaultVimOpt)
  vim.opt.leader = ","
  expect(defaultVimOpt.leader).toBe("\\")
})

test("initialMode affects only newly attached views and the unattached adapter fallback", () => {
  const vim = new Vim({ opt: { initialmode: "normal" } })
  const first = view()
  const controller = vim.controller()
  controller.focus!(first)
  expect(vim.mode).toBe("normal")
  vim.opt.initialmode = "insert"
  expect(vim.mode).toBe("normal")
  const fresh = vim.controller()
  expect(fresh.cursorStyle).toBe("bar")
  fresh.focus!(view())
  expect(vim.mode).toBe("insert")
  controller.focus!(first)
  expect(vim.mode).toBe("normal")
})

test("wrap and lineBreak map live to the view's existing wrap policies", () => {
  const vim = new Vim()
  const options = vim.controller().viewOptions!
  expect(options.wrap).toBe("char")
  vim.opt.linebreak = true
  expect(options.wrap).toBe("word")
  vim.opt.linebreak = false
  expect(options.wrap).toBe("char")
  vim.opt.wrap = false
  expect(options.wrap).toBe("none")
  vim.opt.linebreak = true
  expect(options.wrap).toBe("none")
  vim.opt.wrap = true
  expect(options.wrap).toBe("word")
  vim.opt.tabwidth = 8
  expect(options.tabWidth).toBe(8)
})

test.each([
  ["wrap", "word"],
  ["linebreak", "yes"],
  ["clipboard", "+"],
  ["initialmode", "visual"],
  ["shiftwidth", -1],
  ["tabwidth", 0],
] as const)("invalid %s options are rejected by the live store", (key, value) => {
  const vim = new Vim()
  expect(() => Reflect.set(vim.opt, key, value)).toThrow(`Invalid Vim ${key}`)
})

test("extras cleanup aborts only its own maps and retains subsequent overrides", () => {
  const vim = new Vim()
  const count = vim.maps.length
  const off = registerExtras(vim)
  const custom = () => undefined
  const remove = vim.map("j", custom)
  off()
  off()
  expect(vim.maps).toHaveLength(count + 1)
  expect(vim.resolve(["j"], "normal").exact?.mapping).toBe(custom)
  expect(vim.maps.some((map) => map.keys === "zo")).toBe(false)
  remove()
})

test("leader validates notation with vimKeys and rejects recursive leader expansion", () => {
  const vim = new Vim()
  vim.opt.leader = "<Space>"
  const mapping = () => undefined
  vim.map("<leader>q", mapping)
  expect(vim.resolve([" ", "q"], "normal").exact?.mapping).toBe(mapping)
  expect(() => {
    vim.opt.leader = "<"
  }).toThrow("Unclosed Vim key notation")
  expect(() => {
    vim.opt.leader = "<leader>"
  }).toThrow("Invalid Vim leader")
  expect(vim.opt.leader).toBe("<Space>")
})
