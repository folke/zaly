import type { Select } from "../../src/widgets/select.ts"

import { expect, test, vi } from "vitest"
import { createRef } from "../../src/core/reactive.ts"
import { Vim } from "../../src/input/vim/index.ts"
import { Renderer } from "../../src/renderer/renderer.ts"
import { Picker } from "../../src/services/picker.ts"
import { Input } from "../../src/widgets/input.ts"
import { MockReader, MockWriter } from "../renderer/mock.ts"

const items = [{ text: "option" }]

function setup() {
  const renderer = new Renderer({
    hookSignals: false,
    stdin: new MockReader(),
    stdout: new MockWriter(),
  })
  const input = new Input({ value: "draft" })
  const picker = new Picker(renderer.overlay, input)
  return { input, picker, renderer, surface: renderer.overlay }
}

test("a pre-aborted pick leaves the current picker and input alone", async () => {
  const { input, picker } = setup()
  const original = picker.pick({ items })
  const active = picker.active
  input.replace("query")

  await expect(picker.pick({ items, signal: AbortSignal.abort() })).resolves.toBeUndefined()
  expect(picker.active).toBe(active)
  expect(active?.visible).toBe(true)
  expect(input.text).toBe("query")
  picker.close()
  await expect(original).resolves.toBeUndefined()
  expect(input.text).toBe("draft")
})

test("aborting the top picker closes it and resumes the previous picker", async () => {
  const { input, picker } = setup()
  const lower = picker.pick({ items })
  const lowerNode = picker.active
  input.replace("lower query")

  const ac = new AbortController()
  const upper = picker.pick({ items, signal: ac.signal })
  const upperNode = picker.active
  input.replace("upper query")
  expect(lowerNode?.visible).toBe(false)

  ac.abort()
  await expect(upper).resolves.toBeUndefined()
  expect(upperNode?.visible).toBe(false)
  expect(lowerNode?.visible).toBe(true)
  expect(picker.active).toBe(lowerNode)
  expect(input.text).toBe("lower query")
  expect(picker.isOpen()).toBe(true)

  picker.close()
  await expect(lower).resolves.toBeUndefined()
  expect(picker.isOpen()).toBe(false)
  expect(input.text).toBe("draft")
})

test("aborting a hidden picker does not disturb the current picker or its query", async () => {
  const { input, picker } = setup()
  const ac = new AbortController()
  const lower = picker.pick({ items, signal: ac.signal })
  input.replace("lower query")

  const upper = picker.pick({ items })
  const upperNode = picker.active
  input.replace("upper query")

  ac.abort()
  await expect(lower).resolves.toBeUndefined()
  expect(picker.active).toBe(upperNode)
  expect(upperNode?.visible).toBe(true)
  expect(input.text).toBe("upper query")

  picker.close()
  await expect(upper).resolves.toBeUndefined()
  expect(picker.isOpen()).toBe(false)
  expect(input.text).toBe("draft")
})

test("accepting a pick removes the abort listener", async () => {
  const { input, picker, surface } = setup()
  const ac = new AbortController()
  const close = vi.spyOn(surface, "close")
  const remove = vi.spyOn(ac.signal, "removeEventListener")
  const ref = createRef<Select>()
  const result = picker.pick({ items, ref, signal: ac.signal })
  await ref().emit("accept", { item: items[0] })

  await expect(result).resolves.toEqual(items[0])
  expect(remove).toHaveBeenCalledWith("abort", expect.any(Function))
  expect(picker.isOpen()).toBe(false)
  expect(input.text).toBe("draft")
  ac.abort()
  expect(close).toHaveBeenCalledTimes(1)
})

test("a picker reusing a Normal-mode input receives arrow navigation", async () => {
  const { input, picker, renderer } = setup()
  const vim = new Vim({ initialMode: "normal" })
  renderer.input.controllerFactory = () => vim.controller()
  renderer.ui.add(() => input)
  input.focus()
  renderer.start()
  const ref = createRef<Select>()
  const result = picker.pick({ items: [{ text: "alpha" }, { text: "beta" }], ref })
  try {
    for (let i = 0; i < 5; i++) {
      await Promise.resolve()
      await renderer.render()
    }
    expect(vim.mode).toBe("normal")
    expect(ref().active).toBe(0)
    renderer.input.dispatch({
      type: "key",
      event: { alt: false, ctrl: false, meta: false, shift: false, name: "down" },
    })
    expect(ref().active).toBe(1)
    renderer.input.dispatch({
      type: "key",
      event: { alt: false, ctrl: false, meta: false, shift: false, name: "up" },
    })
    expect(ref().active).toBe(0)
    expect(vim.mode).toBe("normal")
  } finally {
    picker.close()
    await result
    renderer.stop()
    input.buffer.remove()
  }
})
