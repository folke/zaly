import assert from "node:assert/strict"
import { execFileSync } from "node:child_process"
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { createServer } from "node:http"
import { createRequire } from "node:module"
import { tmpdir } from "node:os"
import { dirname, join } from "node:path"

const packages = ["shared", "ai", "tui", "config", "plugin", "agent"]
for (const pkg of packages) await import(`@zaly/${pkg}`)

const {
  TextBuffer,
  BufferView,
  configureEditing,
  preparePaste,
  pasteText,
  defaultInputController,
} = await import("@zaly/tui/edit")
const { createRenderer } = await import("@zaly/tui/renderer")
const plainBuffer = new TextBuffer("")
const plainView = new BufferView(plainBuffer)
configureEditing(plainView, () => ({ pasteMaxLines: 1 }))
assert.equal(typeof preparePaste(plainView, "one\ntwo"), "object")
pasteText(plainView, "one\ntwo")
assert.equal(plainBuffer.objects.length, 1)
pasteText(plainView, "one\ntwo")
assert.equal(plainBuffer.text, "one\ntwo")
assert.equal(plainBuffer.objects.length, 0)
plainView.remove()
const {
  Vim,
  nextWord,
  registerBuiltins,
  defaultVimOpt,
  registerExtras,
  vimKeys: parseVimKeys,
} = await import("@zaly/tui/vim")
const { canonical, keyMatches } = await import("@zaly/tui/keys")
assert.equal(canonical("C-H"), "ctrl-shift-h")
assert.equal(canonical("Ctrl-Escape"), "ctrl-esc")
assert.equal(canonical("D-h"), "meta-h")
assert.deepEqual(parseVimKeys("<M-h><A-h><D-h><C-H>"), [
  "meta-h",
  "alt-h",
  "meta-h",
  "ctrl-shift-h",
])
const metaEvent = { name: "h", alt: false, ctrl: false, shift: false, meta: true }
assert.equal(keyMatches(metaEvent, "Super-h"), true)
assert.equal(keyMatches(metaEvent, "Meta-h"), true)
assert.equal(keyMatches(metaEvent, "Alt-h"), false)
const { input: createInput } = await import("@zaly/tui/widgets/input")
const field = createInput({ value: "draft" })
const { filesSource, renderFileRef } = await import("@zaly/tui/completion/files")
const { autocomplete: createAutocomplete } = await import("@zaly/tui/widgets/autocomplete")
const referenceInput = createInput({ value: "Read @file" })
const referenceSource = filesSource({ cwd: "/tmp" })
const referenceName = "file with spaces, semicolon;.md"
const referenceCompletion = createAutocomplete({
  input: referenceInput,
  sources: {
    files: {
      allowSpaces: true,
      complete: () => [{ file: referenceName, text: referenceName, score: 1 }],
      insert: referenceSource.insert,
      triggers: referenceSource.triggers,
    },
  },
})
await new Promise((resolve) => setImmediate(resolve))
referenceCompletion.select.actions["select.accept"]()
assert.equal(referenceInput.buffer.objects[0].object.data.kind, "file-ref")
const referenceHistory = []
referenceInput.on("history", ({ added }) => referenceHistory.push(added))
referenceInput.actions["input.submit"]()
// oxlint-disable-next-line unicorn/prefer-structured-clone -- Verify persisted history.
const restoredReference = createInput({ history: JSON.parse(JSON.stringify(referenceHistory)) })
restoredReference.actions["input.cursorUp"]()
const referenceSubmission = restoredReference.consume()
assert.equal(referenceSubmission.document.lines[0][1].data.data.path, `/tmp/${referenceName}`)
assert.equal(createInput({ value: `@${referenceName}` }).consume().document, undefined)
referenceInput.buffer.remove()
restoredReference.buffer.remove()
assert(field.buffer instanceof TextBuffer)
assert(field.view instanceof BufferView)
assert.equal("on" in field.buffer, false)
assert.equal("emit" in field.buffer, false)
assert.equal("on" in field.view, false)
assert.equal("emit" in field.view, false)
assert.equal(typeof defaultInputController.key, "function")
const clearHighlight = field.view.highlight(
  { start: { line: 0, column: 0 }, end: { line: 0, column: 3 } },
  { style: (style) => style.primary.bold }
)
assert.equal(field.view.highlights.length, 1)
clearHighlight()
assert.equal(field.view.highlights.length, 0)
field.buffer.insert("!")
assert.equal(field.text, "draft!")
field.undo()
assert.equal(field.text, "draft")
field.buffer.select(0, 5)
field.buffer.insert("new")
assert.equal(field.text, "new")

const vim = new Vim({ opt: { initialmode: "normal" } })
const controller = vim.controller()
field.controller = controller
field.replace("one two", 0)
function vimKeys(adapter, keys) {
  for (const token of Array.isArray(keys) ? keys : parseVimKeys(keys)) {
    const event = {
      alt: false,
      ctrl: false,
      meta: false,
      name: token,
      pattern: token,
      shift: false,
      stopped: false,
      text: token.length === 1 ? token : undefined,
      stop() {
        this.stopped = true
      },
    }
    adapter.capture(event, field.view)
    if (!event.stopped) adapter.key?.(event, field.view)
  }
}
vimKeys(controller, "dw")
assert.equal(field.text, "two")
field.undo()
assert.equal(field.text, "one two")
vimKeys(controller, '"ayiw')
field.replace("X", 0)
vimKeys(controller, '"ap')
assert.equal(field.text, "Xone")
const clipboardVim = new Vim({
  opt: { clipboard: "unnamedplus", initialmode: "normal" },
  clipboard: { read: () => "clipboard", write() {} },
})
const clipboardController = clipboardVim.controller()
field.controller = clipboardController
field.replace("X", 0)
vimKeys(clipboardController, "p")
await clipboardVim.waitForIdle()
assert.equal(field.text, "Xclipboard")
assert.equal(typeof field.readClipboard, "function")
const clipboardImage = {
  type: "image",
  format: "png",
  data: new Uint8Array([1]),
  path: "/tmp/image.png",
}
const richClipboardVim = new Vim({
  opt: { clipboard: "unnamedplus", initialmode: "normal" },
  clipboard: {
    read: () => ({ lines: [[{ type: "object", id: 0, data: clipboardImage }]] }),
    write() {},
  },
})
const richClipboardController = richClipboardVim.controller()
field.controller = richClipboardController
field.replace("X", 0)
vimKeys(richClipboardController, "p")
await richClipboardVim.waitForIdle()
assert.equal(field.text, "X[Image #1]")
const pastedImage = field.consume()
assert.equal(pastedImage.value, "X[Image #1]")
assert.deepEqual(pastedImage.attachments, [clipboardImage])
assert.equal(pastedImage.document.lines[0][1].data.text, "[Image #1]")
field.controller = controller
controller.focus(field.view)
assert.equal(typeof registerBuiltins, "function")
const extrasVim = new Vim({ opt: { initialmode: "normal" } })
const extrasController = extrasVim.controller()
registerExtras(extrasVim)
field.controller = extrasController
extrasController.focus(field.view)
field.replace("one", 0)
vimKeys(extrasController, '"ayiw')
for (const keys of ["zo", "zO"]) {
  const pasted = "a\nb\nc\nd\ne\nf"
  field.buffer.load("")
  field.paste(pasted)
  field.buffer.cursor = 0
  assert.match(field.text, /\[Pasted text #\d+ \+6 lines\]/)
  vimKeys(extrasController, keys)
  assert.equal(field.text, pasted)
  assert.equal(extrasVim.mode, "normal")
  field.undo()
  assert.match(field.text, /\[Pasted text #\d+ \+6 lines\]/)
}
extrasVim.opt.expandtab = true
extrasVim.opt.shiftwidth = 2
for (const [keys, indent] of [
  ["]p", 2],
  ["[p", 2],
  [">p", 4],
  [">P", 4],
  ["<lt>p", 0],
  ["<lt>P", 0],
]) {
  field.replace("  target", 0)
  vimKeys(extrasController, `"a${keys}`)
  const pasted = `${" ".repeat(indent)}one`
  assert.equal(
    field.text,
    keys === "[p" || keys.endsWith("P") ? `${pasted}\n  target` : `  target\n${pasted}`
  )
  vimKeys(extrasController, "u")
  assert.equal(field.text, "  target")
}
field.replace("abc", 1)
vimKeys(extrasController, "[<space>")
assert.equal(field.text, "\nabc")
assert.equal(field.buffer.cursor, 2)
vimKeys(extrasController, "]<space>")
assert.equal(field.text, "\nabc\n")
assert.equal(field.buffer.cursor, 2)
field.controller = controller
controller.focus(field.view)
extrasVim.opt.expandtab = false
extrasVim.opt.shiftwidth = 0
field.replace("one\ntwo\n\nthree", 0)
vimKeys(controller, '""yip')
const paragraphRegister = await vim.getRegister('"')
assert.equal(paragraphRegister.text, "one\ntwo\n")
vimKeys(controller, "}")
assert.equal(field.buffer.cursor, 8)
field.replace("one\n", 0)
vimKeys(controller, '""yap')
const finalParagraphRegister = await vim.getRegister('"')
assert.equal(finalParagraphRegister.text, "one\n\n")
field.replace("abcdef", 1)
vimKeys(controller, "3rX")
await vim.waitForIdle()
assert.equal(field.text, "aXXXef")
vimKeys(controller, "u")
assert.equal(field.text, "abcdef")
field.replace("one two three", 0)
vimKeys(controller, "dw.")
assert.equal(field.text, "three")
field.replace("one two", 0)
vimKeys(controller, "iX<esc>w.")
assert.equal(field.text, "Xone Xtwo")
field.replace("abcdef", 1)
vimKeys(controller, "vll<esc>gv")
assert.deepEqual(field.buffer.selection, { anchor: 1, head: 4 })
assert.equal(field.buffer.cursor, 3)
vimKeys(controller, "o")
assert.deepEqual(field.buffer.selection, { anchor: 4, head: 1 })
vimKeys(controller, ["esc"])
field.replace("One. Two. Three.", 0)
vimKeys(controller, ")")
assert.equal(field.buffer.cursor, 5)
vimKeys(controller, '""yis')
const sentenceRegister = await vim.getRegister('"')
assert.equal(sentenceRegister.text, "Two.")
vimKeys(controller, "das")
assert.equal(field.text, "One. Three.")
field.replace("a(b(c)d)e", 1)
vimKeys(controller, "%")
assert.equal(field.buffer.cursor, 7)
vimKeys(controller, "d%")
assert.equal(field.text, "ae")
field.replace("one\ntwo\nthree", 1)
vimKeys(controller, "100%")
assert.equal(field.buffer.cursor, 9)
field.replace("one two", 5)
vimKeys(controller, "ge")
assert.equal(field.buffer.cursor, 2)
field.replace("one  \n two  ", 0)
vimKeys(controller, "2g_")
assert.equal(field.buffer.cursor, 9)
vimKeys(controller, "3|")
assert.equal(field.buffer.cursor, 8)
field.replace("a,b,c", 0)
vimKeys(controller, "f,;")
await vim.waitForIdle()
assert.equal(field.buffer.cursor, 3)
vim.map("Q", () => ({ find: "t" }))
field.replace("a,b,c", 0)
vimKeys(controller, "Q,;")
await vim.waitForIdle()
assert.equal(field.buffer.cursor, 2)
field.replace("abcdefgh\n12345678", 1)
field.view.configure({ width: 4 })
vimKeys(controller, "gj")
assert.equal(field.buffer.cursor, 5)
vimKeys(controller, "gk")
assert.equal(field.buffer.cursor, 1)
const registry = new Vim({ opt: { initialmode: "normal", leader: "," } })
registry.map("<leader>w", nextWord)
const mappedController = registry.controller()
field.controller = mappedController
field.buffer.replace("one two", 0)
vimKeys(mappedController, ",w")
assert.equal(field.buffer.cursor, 4)
registry.focus = field.view
assert.equal(registry.focus, field.view)
assert.equal(registry.mode, "normal")
vimKeys(mappedController, "d")
assert.deepEqual(registry.operator, { keys: "d", desc: "Delete" })
mappedController.blur(field.view)
assert.equal(registry.operator, undefined)
mappedController.focus(field.view)
vimKeys(mappedController, "o")
assert.equal(field.buffer.text, "one two\n")
assert.equal(registry.mode, "insert")
vimKeys(mappedController, ["esc"])
assert.equal(field.buffer.cursor, 8)
vimKeys(mappedController, "u")
assert.equal(field.buffer.text, "one two")
const namedRegister = await vim.getRegister("a")
assert.equal(namedRegister?.text, "one")
assert.equal(registry.opt.initialmode, "normal")
assert.equal(defaultVimOpt.clipboard, "")
assert.equal(defaultVimOpt.initialmode, "normal")
assert.equal(defaultVimOpt.leader, "\\")
assert.equal(defaultVimOpt.tabwidth, 8)
assert.equal(defaultVimOpt.shiftwidth, 8)
const optModule = await import("@zaly/tui/vim/opt")
assert.equal(optModule.defaultVimOpt.tabwidth, 8)
assert.equal(typeof optModule.validateVimOpt, "function")
assert.equal(registry.controller().viewOptions.wrap, "char")
registry.opt.linebreak = true
assert.equal(registry.controller().viewOptions.wrap, "word")
registry.opt.linebreak = false
assert.equal(registry.controller().viewOptions.wrap, "char")
registry.opt.wrap = false
assert.equal(registry.controller().viewOptions.wrap, "none")
registry.opt.wrap = true
registry.opt.linebreak = true
const mapLifetime = new AbortController()
registry.map("q", "j", { mode: ["n", "v"], signal: mapLifetime.signal })
assert.equal(
  registry.maps.some((map) => map.keys === "q"),
  true
)
mapLifetime.abort()
assert.equal(
  registry.maps.some((map) => map.keys === "q"),
  false
)
registry.g.smoke = true
registry.b(field.buffer).smoke = "buffer"
registry.w(field.view).smoke = "view"
assert.equal(registry.g.smoke, true)
assert.equal(registry.b(field.buffer).smoke, "buffer")
assert.equal(registry.w(field.view).smoke, "view")
registry.map(
  "q",
  async (ctx) => {
    const character = await ctx.api.getchar(ctx.view)
    if (character === undefined) return
    const at = ctx.buf.text.indexOf(character, ctx.offset + 1)
    if (at !== -1) ctx.api.move(ctx.view, ctx.buf.positionAt(at), { inclusive: true })
  },
  { mode: ["n", "o"] }
)
field.replace("a,b,c", 0)
vimKeys(mappedController, "dq,")
await registry.waitForIdle()
assert.equal(field.text, "b,c")
vimKeys(mappedController, ".")
await registry.waitForIdle()
assert.equal(field.text, "c")
registry.map(
  "q",
  async (ctx) => {
    await Promise.resolve()
    ctx.api.move(ctx.view, ctx.buf.positionAt(ctx.offset + ctx.count))
  },
  { mode: ["n", "o"] }
)
field.replace("abcd", 0)
vimKeys(mappedController, "dq")
await registry.waitForIdle()
assert.equal(field.text, "bcd")
vimKeys(mappedController, ".")
await registry.waitForIdle()
assert.equal(field.text, "cd")
registry.opt.expandtab = true
registry.opt.shiftwidth = 2
field.replace("one\ntwo\nthree", 0)
vimKeys(mappedController, ">>j.")
await registry.waitForIdle()
assert.equal(field.text, "  one\n  two\nthree")
vimKeys(mappedController, "u")
assert.equal(field.text, "  one\ntwo\nthree")
field.replace("one\n two\nthree", 0)
vimKeys(mappedController, "3J")
assert.equal(field.text, "one two three")
vimKeys(mappedController, "u")
assert.equal(field.text, "one\n two\nthree")
vimKeys(mappedController, "gJ")
assert.equal(field.text, "one two\nthree")
field.replace("one two", 0)
vimKeys(mappedController, "gUiww.")
await registry.waitForIdle()
assert.equal(field.text, "ONE TWO")
vimKeys(mappedController, "u")
assert.equal(field.text, "ONE two")
field.replace("Abc", 0)
vimKeys(mappedController, "3~")
assert.equal(field.text, "aBC")
field.replace("", 0)
vimKeys(mappedController, "iabc")
registry.api.breakUndo(field.view)
assert.equal(registry.mode, "insert")
assert.equal(field.buffer.cursor, 3)
vimKeys(mappedController, "def<esc>u")
assert.equal(field.text, "abc")
vimKeys(mappedController, "u")
assert.equal(field.text, "")
vimKeys(mappedController, "<ctrl-r><ctrl-r>")
assert.equal(field.text, "abcdef")
assert.equal(field.buffer.cursor, 3)
field.replace("", 0)
vimKeys(mappedController, "iabc<ctrl-g>udef<esc>u")
assert.equal(field.text, "abc")
registry.map(
  ",",
  (ctx) => {
    ctx.api.insert(ctx.buf, ",")
    ctx.api.breakUndo(ctx.view)
  },
  { mode: "i" }
)
field.replace("", 0)
vimKeys(mappedController, "ione,two<esc>u")
assert.equal(field.text, "one,")
field.replace("one\ntwo\nthree", 1)
assert.equal(registry.api.moveLines(field.view, 1), true)
assert.equal(field.text, "two\none\nthree")
assert.deepEqual(field.buffer.positionAt(field.buffer.cursor), { column: 1, line: 1 })
vimKeys(mappedController, "kVj")
assert.equal(registry.api.moveLines(field.view, 1), true)
assert.equal(field.text, "three\ntwo\none")
assert.equal(registry.mode, "visual")
assert.deepEqual(field.buffer.selection, { anchor: 6, head: 13 })
vimKeys(mappedController, "<esc>u")
assert.equal(field.text, "two\none\nthree")
vimKeys(mappedController, "u")
assert.equal(field.text, "one\ntwo\nthree")
field.replace("<one <two> >", 7)
vimKeys(mappedController, "yi<lt>")
const angleYank = await registry.getRegister()
assert.equal(angleYank?.text, "two")
vimKeys(mappedController, "2di>")
assert.equal(field.text, "<>")
vimKeys(mappedController, "u")
const removeYankExtras = registerExtras(registry)
field.replace("'aa' [bb]", 2)
vimKeys(mappedController, "yiq")
const quoteYank = await registry.getRegister()
assert.equal(quoteYank?.text, "aa")
field.replace("([one])", 3)
vimKeys(mappedController, "yib")
const bracketYank = await registry.getRegister()
assert.equal(bracketYank?.text, "one")
vimKeys(mappedController, "cibX<esc>")
assert.equal(field.text, "([X])")
field.replace("one two", 5)
vimKeys(mappedController, "yiw")
assert.equal(field.buffer.cursor, 5)
const retainedYank = await registry.getRegister()
assert.equal(retainedYank?.text, "two")
field.replace("one\ntwo", 1)
vimKeys(mappedController, "Vjy")
assert.equal(field.buffer.cursor, 5)
assert.equal(registry.mode, "normal")
removeYankExtras()
registry.opt.tabwidth = 4
registry.opt.expandtab = true
registry.opt.autoindent = true
field.replace("abc", 3)
registry.api.insertTab(field.view)
assert.equal(field.text, "abc ")
field.view.configure({ tabWidth: 2, expandTab: false })
registry.opt.tabwidth = 8
field.replace("x", 1)
registry.api.insertTab(field.view)
assert.equal(field.text, "x\t")
assert.equal(field.view.tabWidth, 2)
field.view.configure({ tabWidth: undefined, expandTab: undefined })
assert.equal(field.view.tabWidth, 8)
field.replace("  one", 5)
registry.api.insertNewline(field.view)
assert.equal(field.text, "  one\n  ")
registry.opt.autoindent = false
field.replace("  one", 5)
registry.api.insertNewline(field.view)
assert.equal(field.text, "  one\n")
vimKeys(mappedController, "oX<esc>")
assert.equal(field.text, "  one\n\nX")
field.replace("one two", 0)
vimKeys(mappedController, "vllsX<esc>u")
assert.equal(field.text, "one two")
mappedController.unmount(field.view)
registry.focus = undefined
const richBuffer = new TextBuffer()
richBuffer.insertObject({ name: "asset" })
const richFragment = richBuffer.extract()
richBuffer.insertFragment(richFragment)
assert.equal(richBuffer.length, 2)
assert.deepEqual(
  richBuffer.objects.map(({ object }) => object.id),
  [1, 2]
)
richBuffer.undo()
assert.equal(richBuffer.objects.length, 1)
assert(Object.isFrozen(richBuffer.lines))
const signalView = new BufferView(richBuffer)
registry.attach(signalView)
signalView.remove()
assert.equal(signalView.signal.aborted, true)
assert.equal(richBuffer.signal.aborted, false)
richBuffer.remove()
assert.equal(richBuffer.signal.aborted, true)

const globalInputRenderer = await createRenderer({
  hookSignals: false,
  stdin: { isTTY: false, on() {}, off() {} },
  stdout: {
    isTTY: false,
    columns: 80,
    rows: 24,
    write() {
      return true
    },
  },
})
const inheritedA = createInput().mount(globalInputRenderer.mountCtx("ui"))
const inheritedB = createInput().mount(globalInputRenderer.mountCtx("overlay"))
try {
  const sharedVim = new Vim({ opt: { initialmode: "insert" } })
  registerExtras(sharedVim)
  globalInputRenderer.input.controllerFactory = () => sharedVim.controller()
  assert.notEqual(inheritedA.controller, defaultInputController)
  assert.notEqual(inheritedA.controller, inheritedB.controller)
  inheritedB.focus()
  assert.equal(sharedVim.focus, inheritedB.view)
  assert.equal(inheritedA.mode, "insert")
  assert.equal(inheritedB.mode, "insert")
  let modeHits = 0
  const modeOff = globalInputRenderer.actions.bind({
    id: "mode.probe",
    fn: () => modeHits++,
    normal: ["q"],
  })
  const modeKey = {
    name: "q",
    pattern: "q",
    text: "q",
    alt: false,
    ctrl: false,
    meta: false,
    shift: false,
    stopped: false,
    stop() {
      this.stopped = true
    },
  }
  globalInputRenderer.input.dispatch({ type: "key", event: modeKey })
  assert.equal(modeHits, 0)
  sharedVim.api.setMode(inheritedA.view, "normal")
  assert.equal(inheritedA.mode, "normal")
  globalInputRenderer.input.dispatch({ type: "key", event: modeKey })
  assert.equal(modeHits, 0)
  inheritedA.focus()
  globalInputRenderer.input.dispatch({ type: "key", event: modeKey })
  assert.equal(modeHits, 1)
  sharedVim.api.setMode(inheritedA.view, "insert")
  globalInputRenderer.input.dispatch({ type: "key", event: modeKey })
  assert.equal(modeHits, 1)
  assert.equal(globalInputRenderer.actions.dispatch("mode.probe"), true)
  assert.equal(modeHits, 2)
  assert.equal(globalInputRenderer.actions.get("mode.probe").keys, undefined)
  assert.deepEqual(globalInputRenderer.actions.get("mode.probe").vim, { normal: ["q"] })
  modeOff()
  const { select: createSelect } = await import("@zaly/tui/widgets/select")
  const navigation = createSelect({ items: [{ text: "one" }, { text: "two" }] })
    .bind(inheritedA)
    .mount(globalInputRenderer.mountCtx("overlay"))
  try {
    inheritedA.buffer.load("one\ntwo", 0)
    sharedVim.api.setMode(inheritedA.view, "normal")
    globalInputRenderer.input.dispatch({ type: "key", event: { ...modeKey, name: "j", text: "j" } })
    assert.equal(navigation.active, 1)
    assert.equal(inheritedA.buffer.cursor, 0)
  } finally {
    navigation.unmount()
  }
  inheritedA.buffer.load("abc", 2)
  sharedVim.api.setMode(inheritedA.view, "insert")
  globalInputRenderer.input.dispatch({
    type: "key",
    event: { ...modeKey, name: "right", text: undefined },
  })
  assert.equal(inheritedA.buffer.cursor, 3)
  globalInputRenderer.input.dispatch({ type: "key", event: { ...modeKey, name: "X", text: "X" } })
  assert.equal(inheritedA.text, "abcX")
  inheritedA.controller = defaultInputController
  assert.equal(inheritedA.mode, undefined)
  assert.equal(inheritedA.controller, defaultInputController)
  inheritedA.controller = undefined
  assert.notEqual(inheritedA.controller, defaultInputController)
  globalInputRenderer.input.controllerFactory = undefined
  assert.equal(inheritedA.controller, defaultInputController)
  assert.equal(inheritedB.controller, defaultInputController)
} finally {
  inheritedA.unmount()
  inheritedB.unmount()
  inheritedA.buffer.remove()
  inheritedB.buffer.remove()
  globalInputRenderer.stop()
}

const { createMcpTools } = await import("@zaly/agent/mcp")
assert.equal(typeof createMcpTools, "function")

const { McpManager, McpLogs } = await import("@zaly/ai/mcp")
assert.equal(typeof McpManager, "function")
assert.equal(typeof McpLogs, "function")
const { ResourceMatcher } = await import("@zaly/config")
const matcher = new ResourceMatcher(["fixture.get_*"])
assert.equal(matcher.match("fixture.get_test"), true)
assert.equal(matcher.match("fixture.write_test"), false)

const { Secrets, resolveEnv, resolveSecret } = await import("@zaly/shared/secrets")
assert.equal(typeof Secrets, "function")
assert.equal(resolveEnv("$TOKEN", { variables: { TOKEN: "$LITERAL" } }), "$LITERAL")
assert.equal(await resolveSecret("!printf '%s' '$LITERAL'"), "$LITERAL")

const { bm25 } = await import("@zaly/shared/bm25")
assert.ok(bm25([["search"], ["write"]])(["search"])[0] > 0)

const { runQuickJS } = await import("@zaly/shared/quickjs")
assert.deepEqual(
  await runQuickJS("console.log(await fixture.lookup('packed'));", {
    globals: { fixture: { lookup: ([key]) => Promise.resolve({ key, found: true }) } },
  }),
  {
    logs: ['{"key":"packed","found":true}'],
    output: [{ json: '{"key":"packed","found":true}' }],
    truncated: false,
  }
)
await assert.rejects(runQuickJS("while (true) {}", { timeout: 500 }), /QuickJS timed out/)

const { loadCatalog, reasoningLevels, resolveReasoning } = await import("@zaly/ai")
const catalog = await loadCatalog()
assert(Object.keys(catalog.$).length > 0, "Catalog asset is empty")
assert(
  catalog.provider("anthropic")?.models?.some((model) => model.reasoning_options?.length),
  "Reasoning metadata is missing from the packed catalog"
)
const reasoningModel = {
  id: "packed-test",
  reasoning: true,
  reasoning_options: [{ type: "effort", values: ["low", "medium", "high"] }],
}
assert.deepEqual(reasoningLevels(reasoningModel), ["low", "medium", "high"])
assert.equal(resolveReasoning(reasoningModel, "off"), "low")

const { WidgetCollection } = await import("@zaly/plugin/widgets")
const { loadTheme, themeRegistry, ThemeCollection } = await import("@zaly/tui/themes")
for (const id of themeRegistry.keys()) {
  const theme = await loadTheme(id)
  assert.equal(theme.id, id, `Packed theme failed to load: ${id}`)
}

const profile = join(process.cwd(), "test-profile")
for (const key of ["CONFIG", "STATE", "CACHE", "DATA", "LOG", "TMP"]) {
  process.env[`ZALY_${key}`] = join(profile, key.toLowerCase())
  mkdirSync(process.env[`ZALY_${key}`], { recursive: true })
}
mkdirSync(join(process.cwd(), ".zaly"), { recursive: true })
writeFileSync(
  join(profile, "config/config.json"),
  JSON.stringify({
    bash: { env: { ZALY_TEST_KEY: "$ZALY_TEST_KEY" } },
    keymap: { test: "A" },
    ui: { shiki: "auto" },
  })
)
writeFileSync(
  join(profile, "config/models.json"),
  JSON.stringify({ local: { models: [{ id: "test", input: ["text"] }] } })
)
writeFileSync(join(profile, "state/state.json"), JSON.stringify({ lastModel: "local/test" }))
const { dotenv } = await import("@zaly/shared/paths")
writeFileSync(join(profile, "config/.env"), "ZALY_TEST_KEY=packed-env\n")
const loadedEnv = await dotenv(join(profile, "config"), { apply: true })
assert.equal(loadedEnv.ZALY_TEST_KEY, "packed-env")
const { loadConfig } = await import("@zaly/config")
const { Logger } = await import("@zaly/shared/logger")
const config = await loadConfig({ cwd: process.cwd(), logger: new Logger() })
assert.equal(config.$.keymap.test, "shift-a", "Packed config did not normalize keymaps")
assert.equal(config.$.ui.shiki, "auto")
assert.equal(config.$.vim.extras, true)
assert.equal(config.$.vim.opt.clipboard, "unnamedplus")
assert.equal(config.$.vim.opt.wrap, true)
assert.equal(config.$.vim.opt.linebreak, true)
assert.equal(config.$.vim.opt.shiftround, true)
assert.equal(config.$.vim.opt.shiftwidth, 2)
assert.equal(config.$.vim.opt.tabwidth, 2)
assert.equal(config.$.vim.opt.timeoutlen, 300)
assert.equal(config.$.bash.env.ZALY_TEST_KEY, "packed-env")
assert.equal(config.models.$.local.models[0].id, "test", "Packed model validation failed")
assert.equal(config.state.$.lastModel, "local/test", "Packed state validation failed")

const { toolRegistry } = await import("@zaly/agent")
const fetchTool = await toolRegistry.load("fetch")
const webpage = `<html><head><title>Packed fetch</title></head><body><main><h1>Documentation</h1><a href="https://example.com/guide">Guide</a><table><tr><th>A</th></tr><tr><td>B</td></tr></table></main></body></html>`
const server = createServer((_req, res) => {
  res.writeHead(200, { "Content-Type": "text/html" })
  res.end(webpage)
})
await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve))
const { runTool } = await import("@zaly/ai")
const { BUILTIN_STATE, Session } = await import("@zaly/agent/session")
const timelinePath = join(mkdtempSync(join(profile, "custom-entry-")), "session.jsonl")
const timeline = await Session.load({ path: timelinePath })
await timeline.start({ modelId: "packed/search-model" })
const stateId = await timeline.setState("packed-state", { count: 42 })
await timeline.add({ role: "user", content: "before custom data" })
const customId = await timeline.addCustom({
  kind: "packed-report",
  data: { passed: 42, labels: ["node", "bun"] },
})
assert.equal(timeline.head, customId)
assert.equal(timeline.messages.length, 1, "Custom node entered model context")
await timeline.close()
const restoredTimeline = await Session.load({ path: timelinePath })
try {
  assert.equal(restoredTimeline.head, customId)
  assert.equal(restoredTimeline.messages.length, 1)
  assert.deepEqual(restoredTimeline.getState("packed-state"), { count: 42 })
  const storedCustom = []
  for (const node of await restoredTimeline.nodes({ scope: "full" }))
    if (node.type === "custom") storedCustom.push(node)
  assert.equal(storedCustom.length, 1)
  assert.deepEqual(storedCustom[0].data, { passed: 42, labels: ["node", "bun"] })
  assert.equal(storedCustom[0].kind, "packed-report")
  assert.equal(storedCustom[0].v, 3)
  assert.equal("settings" in storedCustom[0], false)
  const compactId = await restoredTimeline.compact({
    summary: { role: "system", kind: "compaction-summary", content: "packed summary" },
    tail: 0,
  })
  const compacts = await restoredTimeline.nodes({
    filter: (node) => node.type === "compact",
    limit: 1,
  })
  assert.equal(compacts.length, 1)
  assert.equal(compacts[0].uuid, compactId)
  assert.equal(compacts[0].type, "compact", "Session.nodes projected a compaction as a message")
  assert.equal(compacts[0].summary.content, "packed summary")
  assert.equal(compacts[0].v, 3)
  assert.equal("settings" in compacts[0], false)
  assert.equal(restoredTimeline.messages[0].content, "packed summary")
  assert.equal(compacts[0].state.find((node) => node.kind === "packed-state").uuid, stateId)
  assert.deepEqual(restoredTimeline.getState("packed-state"), { count: 42 })
  const physicalState = await restoredTimeline.nodes({
    scope: "full",
    filter: (node) => node.type === "state" && node.kind === "packed-state",
  })
  assert.equal(physicalState.length, 1)
  const reloaded = await Session.load({ path: timelinePath })
  try {
    assert.deepEqual(reloaded.getState("packed-state"), { count: 42 })
    assert.equal(reloaded.settings.modelId, "packed/search-model")
  } finally {
    await reloaded.close()
  }
} finally {
  await restoredTimeline.close()
}
let fetched
try {
  fetched = await runTool(fetchTool, { url: `http://127.0.0.1:${server.address().port}/` }, {})
} finally {
  server.closeAllConnections()
  await new Promise((resolve) => server.close(resolve))
}
assert.equal(fetched.isError, false, JSON.stringify(fetched.error))
assert.equal(fetched.meta.kind, "fetch", "Packed fetch lost sidecar metadata")
assert.equal(fetched.meta.format, "markdown")
const markdown = fetched.content.find((part) => part.type === "text")
assert.equal(markdown.format, "markdown")
assert(markdown.text.includes("# Documentation"), "Packed fetch lost Markdown headings")
assert(markdown.text.includes("[Guide](https://example.com/guide)"), "Packed fetch lost hyperlinks")
assert(/\| A\s*\|/.test(markdown.text), "Packed fetch lost table conversion")

const { createCtx, effect, signal } = await import("@zaly/tui")
const { textFragment } = await import("@zaly/tui/edit")
const { doc: createDoc } = await import("@zaly/tui/widgets/doc")
const savedDoc = createDoc({ doc: referenceSubmission.document, renderObject: renderFileRef })
const savedCtx = await createCtx({ width: 120 })
const savedRows = await savedDoc.render(savedCtx)
const plainRows = await createDoc({ doc: textFragment("plain document") }).render(savedCtx)
assert(plainRows.join("\n").includes("plain document"))
assert(savedRows.join("\n").includes(referenceName))
assert(savedRows.join("\n").includes("\u001b]8;"))
const markedImage = createInput({ value: "See " })
markedImage.attach(clipboardImage)
markedImage.insert(" here.")
const imageSubmission = markedImage.consume()
assert.equal(imageSubmission.value, "See [Image #1] here.")
assert.equal(imageSubmission.attachments.length, 1)
assert.equal(imageSubmission.document.lines[0][1].data.text, "[Image #1]")
assert.equal(imageSubmission.document.lines[0][1].data.kind, "attachment")
markedImage.buffer.remove()
const imageHistoryInput = createInput()
imageHistoryInput.attach(clipboardImage)
imageHistoryInput.actions["input.submit"]()
assert.equal(imageHistoryInput.history.length, 1)
imageHistoryInput.actions["input.cursorUp"]()
const recalledImage = imageHistoryInput.consume()
assert.equal(recalledImage.value, "[Image #1]")
assert.equal(recalledImage.attachments.length, 1)
assert.deepEqual(recalledImage.attachments[0].data, clipboardImage.data)
imageHistoryInput.buffer.remove()
const { diff } = await import("@zaly/tui/widgets/diff")
const editPath = join(profile, "patch-edit.txt")
const editOriginal = `${Array.from({ length: 100 }, (_, i) => `line ${i}`).join("\r\n")}\r\n`
writeFileSync(editPath, editOriginal)
const edited = await runTool(
  await toolRegistry.load("edit"),
  {
    path: editPath,
    edits: [{ oldText: "line 50", newText: "patched 😀" }],
  },
  {}
)
assert.equal(edited.isError, false)
assert.equal(typeof edited.meta.patch, "string", "Packed edits did not emit a patch")
assert.equal(edited.meta.content, undefined)
const patchDiff = diff({ original: edited.meta.original, patch: edited.meta.patch })
const fullDiff = diff({ original: editOriginal, modified: readFileSync(editPath, "utf8") })
assert.deepEqual(patchDiff.input, fullDiff.input, "Packed patch reconstruction lost content")
const editCtx = await createCtx({ width: 80 })
assert.deepEqual(await patchDiff.render(editCtx), await fullDiff.render(editCtx))
patchDiff.unmount()
fullDiff.unmount()
const { input } = await import("@zaly/tui/widgets/input")
const undoDraft = input({ value: "draft" })
undoDraft.replace("changed", 2)
undoDraft.undo()
assert.equal(undoDraft.text, "draft")
assert.equal(undoDraft.buffer.cursor, 5)
undoDraft.redo()
assert.equal(undoDraft.text, "changed")
assert.equal(undoDraft.buffer.cursor, 2)
undoDraft.replace("")
undoDraft.paste("long pasted content\n".repeat(6))
undoDraft.actions["input.deleteCharBack"]()
undoDraft.undo()
assert.equal(undoDraft.consume().value, "long pasted content\n".repeat(6))
const { Emitter } = await import("@zaly/shared")
const { loadPlugin } = await import("@zaly/plugin/host")
const pluginRequire = createRequire(import.meta.resolve("@zaly/plugin"))
const { Type } = pluginRequire("typebox")
const { Check } = pluginRequire("typebox/value")
const pluginDir = mkdtempSync(join(tmpdir(), "zaly-packed-plugin-"))
try {
  // Deliberately shadow the host with an incompatible plugin-local installation.
  const local = join(pluginDir, "node_modules/@zaly/tui")
  mkdirSync(local, { recursive: true })
  writeFileSync(
    join(local, "package.json"),
    JSON.stringify({
      name: "@zaly/tui",
      type: "module",
      exports: { ".": "./index.mjs" },
    })
  )
  writeFileSync(join(local, "index.mjs"), "throw new Error('plugin-local runtime must not load')")
  const localTypeBox = join(pluginDir, "node_modules/typebox")
  mkdirSync(localTypeBox, { recursive: true })
  writeFileSync(
    join(localTypeBox, "package.json"),
    JSON.stringify({
      name: "typebox",
      type: "module",
      exports: { ".": "./index.mjs" },
    })
  )
  writeFileSync(
    join(localTypeBox, "index.mjs"),
    "throw new Error('plugin-local TypeBox must not load')"
  )
  const path = join(pluginDir, "plugin.ts")
  for (const type of ["commonjs", "module"]) {
    writeFileSync(join(pluginDir, "package.json"), JSON.stringify({ type }))
    for (const version of [1, 2]) {
      writeFileSync(join(pluginDir, "helper.ts"), `export const value: number = ${version}`)
      writeFileSync(
        path,
        `
      import { signal, effect } from '@zaly/tui'
      import { themeRegistry } from '@zaly/tui/themes'
      import { input } from '@zaly/tui/widgets/input'
      import { toolRegistry } from '@zaly/agent'
      import { runTool } from '@zaly/ai'
      import { Emitter } from '@zaly/shared'
      import { loadPlugin } from '@zaly/plugin/host'
      import { WidgetCollection } from '@zaly/plugin/widgets'
      import type { CustomMessage } from '@zaly/plugin'
      import { Type } from 'typebox'
      import { Check } from 'typebox/value'
      import { value } from './helper.ts'
      export default async (api: any) => {
        api.ui.themes.register({ id: 'packed-plugin-probe', fg: '#ffffff', bg: '#000000' })
        api.ui.registerWidget({ type: 'footer', kind: 'packed-widget', render: () => 'widget-${version}' })
        api.agent.send([
          { kind: 'build-report', content: 'passed', meta: { data: { passed: ${version} } } } satisfies CustomMessage,
          { role: 'user', kind: 'explicit-user', content: 'user input' },
        ], { run: false })
        api.agent.notify('probe', {
          version: ${version}, value, signal, effect, themeRegistry, input,
          toolRegistry, runTool, Emitter, loadPlugin, WidgetCollection, Type, Check,
          registered: (await api.ui.themes.list()).some(theme => theme.id === 'packed-plugin-probe'),
        })
      }
    `
      )
      let captured
      let sent
      const facadeSession = await Session.load({ defaults: { workspace: process.cwd() } })
      const themes = new ThemeCollection()
      const widgets = new WidgetCollection()
      const result = await loadPlugin(path, {
        config,
        themes,
        widgets,
        logger: new Logger(),
        agent: {
          session: facadeSession,
          ctx: {
            session: facadeSession,
            agent: {
              send: (messages) => {
                sent = messages
              },
              notify: (_name, data) => {
                captured = data
              },
            },
          },
        },
      })
      if (!result.ok) throw result.error
      try {
        assert.equal(result.plugin.api.ui.execAction("app.view", { view: "compact" }), false)
        const sessionApi = result.plugin.api.session
        assert.equal(sessionApi.id, facadeSession.id)
        assert.equal(sessionApi.workspace, process.cwd())
        await sessionApi.setState("packed-shared-state", { version })
        assert.deepEqual(facadeSession.getState("packed-shared-state"), { version })
        assert.deepEqual(sessionApi.getState("packed-shared-state"), { version })
        await assert.rejects(
          sessionApi.setState(BUILTIN_STATE.settings, {}),
          /built-in session state/
        )
        await sessionApi.addCustom({ kind: BUILTIN_STATE.settings, data: { annotation: true } })
        const sessionNodes = await sessionApi.nodes()
        assert(
          sessionNodes.some(
            (node) => node.type === "custom" && node.kind === BUILTIN_STATE.settings
          )
        )
        assert(
          sessionNodes.some((node) => node.type === "state" && node.kind === "packed-shared-state")
        )
        assert.deepEqual(
          sent,
          [
            {
              role: "system",
              kind: "build-report",
              content: "passed",
              meta: { data: { passed: version }, source: "plugin:plugin" },
            },
            {
              role: "user",
              kind: "explicit-user",
              content: "user input",
              meta: { source: "plugin:plugin" },
            },
          ],
          "Packed plugin messages were not normalized at the API boundary"
        )
        assert.equal(captured.version, version, "Plugin entry did not reload")
        assert.equal(captured.value, version, "Plugin helper did not reload")
        for (const [name, expected] of Object.entries({
          signal,
          effect,
          themeRegistry,
          input,
          toolRegistry,
          runTool,
          Emitter,
          loadPlugin,
          WidgetCollection,
          Type,
          Check,
        })) {
          assert.equal(captured[name], expected, `Plugin has a separate instance of ${name}`)
        }
        const registeredWidget = widgets.get("footer", { kind: "packed-widget" })
        assert(registeredWidget, "Plugin widget registration did not reach host")
        assert.equal(registeredWidget.render({}, {}), `widget-${version}`)
        assert(captured.registered, "Plugin cannot see the host's theme registration")
        assert(themes.registered.some((theme) => theme.id === "packed-plugin-probe"))
        const hostSignal = signal(0)
        const pluginSignal = captured.signal(0)
        const hostValues = []
        const pluginValues = []
        const stopHost = effect(() => {
          hostValues.push(pluginSignal.get())
        })
        const stopPlugin = captured.effect(() => {
          pluginValues.push(hostSignal.get())
        })
        try {
          pluginSignal.set(1)
          hostSignal.set(2)
          assert.deepEqual(hostValues, [0, 1], "Host effect did not track plugin signal")
          assert.deepEqual(pluginValues, [0, 2], "Plugin effect did not track host signal")
        } finally {
          stopHost()
          stopPlugin()
        }
      } finally {
        await result.plugin.dispose()
        await facadeSession.close()
      }
      assert.equal(themes.registered.length, 0, "Plugin theme cleanup did not reach host")
      assert.deepEqual(widgets.list("footer"), [], "Plugin widget cleanup did not reach host")
    }
  }

  const eventReceiverPath = join(pluginDir, "event-receiver.ts")
  const eventSenderPath = join(pluginDir, "event-sender.ts")
  writeFileSync(
    eventReceiverPath,
    `export default (api: any) => {
    api.events.on('custom:packed-bus', async (event: any) => {
      api.agent.notify('packed-bus', event.data)
    })
    api.events.on('session:node', (event: any) => {
      api.agent.notify('session-node', event.node.kind)
    })
  }`
  )
  writeFileSync(
    eventSenderPath,
    `export default async (api: any) => {
    await api.events.emit('custom:packed-bus', { shared: true })
  }`
  )
  const customNotifications = []
  const sessionNotifications = []
  const eventHost = {
    events: new Emitter(),
    logger: new Logger(),
    ctx: Object.assign(new Emitter(), {
      session: new Emitter(),
      agent: Object.assign(new Emitter(), {
        tasks: new Emitter(),
        notify: (name, data) => {
          if (name === "session-node") sessionNotifications.push(data)
          else customNotifications.push(data)
        },
      }),
    }),
  }
  eventHost.agent = Object.assign(eventHost.ctx.agent, { ctx: eventHost.ctx })
  const receiver = await loadPlugin(eventReceiverPath, eventHost)
  if (!receiver.ok) throw receiver.error
  try {
    const sender = await loadPlugin(eventSenderPath, eventHost)
    if (!sender.ok) throw sender.error
    try {
      assert.deepEqual(
        customNotifications,
        [{ shared: true }],
        "Plugins did not share the custom event bus"
      )
      const previousSession = eventHost.ctx.session
      await previousSession.emit("node", { node: { kind: "before" } })
      const nextSession = new Emitter()
      eventHost.ctx.session = nextSession
      await eventHost.ctx.emit("session", {
        action: "new",
        prev: previousSession,
        session: nextSession,
      })
      await previousSession.emit("node", { node: { kind: "detached" } })
      await nextSession.emit("node", { node: { kind: "after" } })
      assert.deepEqual(
        sessionNotifications,
        ["before", "after"],
        "Session event source did not rebind"
      )
      await receiver.plugin.dispose()
      await nextSession.emit("node", { node: { kind: "disposed" } })
      assert.equal(sessionNotifications.length, 2, "Disposed plugin retained session subscriptions")
      await sender.plugin.api.events.emit("custom:packed-bus", { shared: false })
      assert.equal(
        customNotifications.length,
        1,
        "Disposed plugin retained a custom event listener"
      )
    } finally {
      await sender.plugin.dispose()
    }
  } finally {
    await receiver.plugin.dispose()
  }

  const pluginManifest = pluginRequire("@zaly/plugin/package.json")
  const hostPackages = [
    "@zaly/plugin",
    ...Object.keys(pluginManifest.dependencies).filter((id) => id.startsWith("@zaly/")),
    "typebox",
  ]
  const ids = hostPackages.flatMap((name) => {
    const manifest =
      name === "typebox"
        ? JSON.parse(
            readFileSync(join(dirname(pluginRequire.resolve(name)), "../package.json"), "utf8")
          )
        : pluginRequire(`${name}/package.json`)
    return Object.keys(manifest.exports)
      .filter((key) => key !== "./package.json")
      .map((key) => (key === "." ? name : name + key.slice(1)))
  })
  writeFileSync(
    path,
    `
    ${ids.map((id, i) => `import * as m${i} from ${JSON.stringify(id)}`).join("\n")}
    export default (api: any) => api.agent.notify('exports', [${ids.map((_, i) => `m${i}`).join(",")}])
  `
  )
  let publicModules
  const allExports = await loadPlugin(path, {
    logger: new Logger(),
    agent: {
      ctx: {
        agent: {
          notify: (_name, modules) => {
            publicModules = modules
          },
        },
      },
    },
  })
  if (!allExports.ok) throw allExports.error
  try {
    assert.equal(publicModules.length, ids.length)
    for (const [i, id] of ids.entries()) {
      const expected = pluginRequire(id)
      for (const key of Object.keys(expected)) {
        assert.equal(
          publicModules[i][key],
          expected[key],
          `Host export identity differs: ${id}.${key}`
        )
      }
    }
  } finally {
    await allExports.plugin.dispose()
  }
} finally {
  rmSync(pluginDir, { recursive: true, force: true })
}

const { markdown: mathMarkdown } = await import("@zaly/tui/widgets/markdown")
let mathBytes = ""
const mathNode = mathMarkdown(
  String.raw`$$\frac{1}{${process.pid}} + \mathbb{R} + \begin{cases}0 & x < 0 \\ 1 & x \ge 0\end{cases}$$`
)
mathNode.mount({
  input: {
    blur() {},
    queries: { xtVersion: async () => ({ name: "kitty", version: "0" }) },
  },
  surface: "history",
})
try {
  const rows = await mathNode.render(
    await createCtx({
      transmit: (seq) => {
        mathBytes += seq
      },
      width: 40,
    })
  )
  assert(mathBytes.includes("\x1b_Ga=t,"), "Packed math did not transmit a generated image")
  assert(rows.join("\n").includes("\u{10eeee}"), "Packed math lost image placement")
} finally {
  mathNode.unmount()
}

const mermaidNode = mathMarkdown(
  `\`\`\`mermaid\nflowchart LR\nA[Source ${process.pid}] --> B[Terminal]\n\`\`\``
)
let mermaidBytes = ""
mermaidNode.mount({
  input: {
    blur() {},
    queries: { xtVersion: async () => ({ name: "kitty", version: "0" }) },
  },
  surface: "history",
})
try {
  const rows = await mermaidNode.render(
    await createCtx({
      transmit: (sequence) => {
        mermaidBytes += sequence
      },
      width: 60,
    })
  )
  assert(mermaidBytes.includes("\x1b_Ga=t,"), "Packed Mermaid did not transmit a generated image")
  assert(rows.join("\n").includes("\u{10eeee}"), "Packed Mermaid lost image placement")
  const diagram = mermaidNode.children.find((child) => typeof child.state.src === "string")
  assert(diagram, "Packed Mermaid did not create an image child")
  const svg = readFileSync(diagram.state.src, "utf8")
  assert(svg.includes("pele-flowchart"), "Packed Mermaid did not use Pele")
  assert(
    !svg.match(/<[^>]+>/g).some((tag) => tag.includes("var(")),
    "Packed Mermaid retained unresolved CSS variables"
  )
} finally {
  mermaidNode.unmount()
}

// An active app handle lets the intentionally unreferenced worker finish its request.
const keepAlive = setInterval(() => {}, 1000)
try {
  const { codeToAnsi } = await import("@zaly/tui/shiki")
  const code = "const answer = 42"
  const highlighted = await codeToAnsi(code, "typescript")
  assert(highlighted.includes("\u001b["), "Shiki worker did not highlight the code")
  const system = await loadTheme("system")
  const generated = await codeToAnsi('"hello"', "typescript", { theme: system })
  assert(generated.includes("\u001b[32m"), "Generated theme lost its terminal ANSI colors")
  assert(!generated.includes("38;2;"), "Generated ANSI theme invented RGB colors")
} finally {
  clearInterval(keepAlive)
}

const { promptRegistry } = await import("@zaly/agent")
const docsPrompt = await promptRegistry.load("docs", {})
const docsRoot = docsPrompt.match(/^- Main docs: (.+) \(https:/m)?.[1]
assert(docsRoot, "Documentation prompt did not provide a docs path")
assert(docsPrompt.includes(`- Tui docs: ${join(docsRoot, "tui")}`))
for (const [file, heading] of [
  ["extend/building-plugins.md", "# Building Plugins"],
  ["reference/plugin-events.md", "## session"],
  ["tui/widgets/select.md", "## Actions"],
]) {
  const doc = readFileSync(join(docsRoot, file), "utf8")
  assert(doc.includes(heading), `Packed documentation is missing ${heading}: ${file}`)
}
const cli = JSON.parse(readFileSync("node_modules/@zaly/cli/package.json", "utf8"))
const entry = typeof cli.bin === "string" ? cli.bin : cli.bin.zaly
const version = execFileSync(process.execPath, [`node_modules/@zaly/cli/${entry}`, "--version"], {
  encoding: "utf8",
  timeout: 15_000,
}).trim()
assert.equal(version, cli.version)
console.log(
  `${process.versions.bun ? "Bun" : "Node"}: packed exports, catalog, theme, Shiki worker, and CLI version passed`
)
