import type { FooterConfig } from "@zaly/config"
import type { Node } from "@zaly/tui"
import type { PickOpts, ToggleItem } from "@zaly/tui/services/picker"
import type { App } from "../src/app/app.ts"

import { defaultSettings } from "@zaly/config"
import { WidgetCollection } from "@zaly/plugin/widgets"
import { createCtx, createStore, signal, unwrap } from "@zaly/tui"
import { picker } from "@zaly/tui/widgets/picker"
import { expect, test, vi } from "vitest"
import { editConfig } from "../src/app/config.ts"

type FooterOpts = PickOpts<ToggleItem>
type ConfigRow = { prop: string[]; toggle: () => Promise<void> }

async function runEditor(
  initial: string[],
  edit: (opts: FooterOpts, state: { footer: FooterConfig }) => Promise<void>
) {
  const widgets = new WidgetCollection()
  widgets.register({
    kind: "plugin-probe",
    type: "footer",
    desc: "Plugin description",
    render: () => "probe",
  })
  const state = createStore({
    footer: { ...structuredClone(defaultSettings.ui.footer), left: initial },
  })
  const set = vi.fn()
  const app = {
    $: defaultSettings,
    ctx: { widgets: async () => widgets },
    state,
    config: {
      user: {
        get: (prop: string[]) => (prop.join(".") === "ui.footer.left" ? initial : undefined),
        set,
      },
    },
    pick: async (opts: { title: string; items: unknown }) => {
      if (opts.title === "Pick Footer Widgets") {
        await edit(opts as FooterOpts, state)
        return
      }
      await (opts.items as ConfigRow[])
        .find((item) => item.prop.join(".") === "ui.footer.left")!
        .toggle()
    },
    notify: vi.fn(),
    reload: vi.fn(),
  }
  await editConfig(app as unknown as App)
  return { set, state, app }
}

const action = (node: Node, id: string) => node.action(id)

const settle = async () => {
  for (let i = 0; i < 128; i++) await Promise.resolve()
}

test("footer editor preserves configured groups and offers removed default groups", async () => {
  const initial = ["model reasoning", "cwd", "custom missing"]
  const { set } = await runEditor(initial, async (opts) => {
    const items = unwrap(opts.items!)
    if (typeof items === "function") throw new Error("Expected item list")
    expect(items.filter((item) => item.enabled).map((item) => item.name)).toEqual(initial)
    expect(items.some((item) => item.name === "spinner zaly" && !item.enabled)).toBe(true)
    expect(items.some((item) => item.name === "cwd branch" && !item.enabled)).toBe(true)
    expect(items.some((item) => item.name === "branch" && !item.enabled)).toBe(true)
    expect(items.find((item) => item.name === "branch")?.desc).toContain("Git branch")
    expect(items.some((item) => item.name === "sep")).toBe(false)
    expect(items.find((item) => item.name === "plugin-probe")?.desc).toBe("Plugin description")
    expect(items.find((item) => item.name === "custom missing")?.desc).toContain("Unknown")
    expect(items.find((item) => item.name === "model reasoning")?.desc).not.toContain("Unknown")
    expect(opts.sort).toBe(false)
  })
  expect(set).not.toHaveBeenCalled()
})

test("reordering refreshes the actual picker, retains selection, and previews immediately", async () => {
  const { set } = await runEditor(["zaly", "cwd", "*"], async (opts, state) => {
    const [pattern, setPattern] = signal("")
    const select = picker({ ...opts, pattern })
    select.ref(opts.ref)
    try {
      await settle()
      expect(select.item?.name).toBe("zaly")
      action(select, "footer.down")
      await settle()
      const items = unwrap(select.state.items)
      expect(items.slice(0, 3).map((item) => item.name)).toEqual(["cwd", "zaly", "*"])
      expect(select.item?.name).toBe("zaly")
      expect(select.active).toBe(1)
      expect(state.footer.left).toEqual(["cwd", "zaly", "*"])
      setPattern("zaly")
      await settle()
      action(select, "footer.up")
      await settle()
      expect(select.item?.name).toBe("zaly")
      expect(select.active).toBe(0)
      expect(state.footer.left).toEqual(["zaly", "cwd", "*"])
      action(select, "footer.down")
      await settle()
      const renderCtx = await createCtx({ width: 100 })
      const rows = await select.render(renderCtx)
      expect(rows.join("\n")).toContain("zaly")
    } finally {
      await select.emit("unmount")
    }
  })
  expect(set).toHaveBeenCalledWith(["ui", "footer", "left"], ["cwd", "zaly", "*"])
})

test("toggling groups and new widgets previews both sides without saving early", async () => {
  const { set } = await runEditor(["zaly", "cwd branch"], async (opts, state) => {
    const right = state.footer.right
    const select = picker({ ...opts, pattern: "" })
    select.ref(opts.ref)
    try {
      await settle()
      select.active = 1
      action(select, "footer.toggle")
      expect(state.footer.left).toEqual(["zaly"])
      expect(state.footer.right).toBe(right)
      const items = unwrap(select.state.items)
      select.active = items.findIndex((item) => item.name === "plugin-probe")
      action(select, "footer.toggle")
      expect(state.footer.left).toEqual(["zaly", "plugin-probe"])
    } finally {
      await select.emit("unmount")
    }
  })
  expect(set).toHaveBeenCalledWith(["ui", "footer", "left"], ["zaly", "plugin-probe"])
})
