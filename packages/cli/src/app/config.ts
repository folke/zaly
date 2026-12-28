import type { Config, ResolvedConfig } from "@zaly/config"
import type { MaybePromise } from "@zaly/shared"
import type { PropPath, PropValue } from "@zaly/shared/prop"
import type { RenderCtx } from "@zaly/tui"
import type { ToggleItem } from "@zaly/tui/services/picker"
import type { PickerItem } from "@zaly/tui/widgets/picker"
import type { OptionRenderCtx, Select } from "@zaly/tui/widgets/select"
import type { App } from "./app.ts"
import type { WidgetLayout } from "./widgets/layout.ts"

import { searchRegistry } from "@zaly/agent"
import { defaultSettings } from "@zaly/config"
import { fitAnsi, stringWidth } from "@zaly/shared/ansi"
import { propGet } from "@zaly/shared/prop"
import { createRef, signal, unwrap } from "@zaly/tui"
import { inspect } from "@zaly/tui/style"
import { isDeepStrictEqual as is } from "node:util"
import { REASONING_EFFORTS } from "../types.ts"
import { FooterLayout } from "./widgets/footer.ts"
import { HeaderLayout } from "./widgets/header.ts"

type ConfigProp<T = unknown> = PropPath<Config, T>
type ConfigValue<T extends ConfigProp> = PropValue<Config, T>
type ConfigItem<T extends ConfigProp = ConfigProp, V = ConfigValue<T>> = PickerItem & {
  name: string
  prop: T
  value?: V
  default?: V
  initial?: V
  desc: string
  options?: readonly V[]
  toggle: () => MaybePromise
  render?: (value: V, ctx: RenderCtx) => string
  notify?: (value: V) => string | undefined
}
type OptionOpts<T extends ConfigProp> = Partial<ConfigItem<T>> &
  Pick<ConfigItem<T>, "name" | "prop" | "desc"> &
  (Pick<ConfigItem<T>, "options"> | Pick<ConfigItem<T>, "toggle">) & { inherit?: boolean }
type ToggleOpts<T extends ConfigProp<boolean>> = Omit<OptionOpts<T>, "options" | "toggle">

type SessionTreeSection = ResolvedConfig["ui"]["sessionTree"][number]

function renderPct(value: number | undefined, ctx: RenderCtx): string {
  const s = ctx.style
  return s.syntaxSpecial(`${Math.round((value ?? 0) * 100)}%`)
}

function renderItem(item: ConfigItem, ctx: OptionRenderCtx<ConfigItem>): [string, string] {
  const s = ctx.style
  const v = item.value
  const isDefault = is(v, item.default)
  const label = s.add({
    bold: !isDefault,
    dim: isDefault && !ctx.active,
  })(item.name)
  let value: string
  if (v === undefined) value = s.muted("unset")
  else if (item.render) value = item.render(v, ctx)
  else if (typeof v === "boolean") value = v ? s.mdListChecked("[x]") : s.mdListUnchecked("[ ]")
  else value = inspect(v, { indent: 0, style: s })
  return [label, value]
}

function renderer() {
  let items: readonly ConfigItem[] = []
  let labelWidth = 0
  let valueWidth = 0

  const update = (ctx: OptionRenderCtx<ConfigItem>) => {
    if (ctx.items === items) return
    items = ctx.items
    const rendered = items.map((item) => renderItem(item, ctx))
    labelWidth = rendered.reduce((max, [label]) => Math.max(max, stringWidth(label)), 0)
    valueWidth = Math.min(
      50,
      rendered.reduce((max, [, value]) => Math.max(max, stringWidth(value)), 0)
    )
  }

  return (item: ConfigItem, ctx: OptionRenderCtx<ConfigItem>): string => {
    update(ctx)
    const s = ctx.style
    const [label, value] = renderItem(item, ctx)
    const labelStr = fitAnsi(label, labelWidth)
    const valueStr = fitAnsi(value, valueWidth)
    return `${labelStr}    ${valueStr}    ${item.desc ? s.muted(item.desc) : ""}`
  }
}

function normalizeFooterGroup(group: string): string {
  return group.trim().split(/\s+/).filter(Boolean).join(" ")
}

async function pickLayout(opts: {
  spec: string[]
  layout: WidgetLayout
  preview: (selected: string[]) => void
}): Promise<string[]> {
  const { spec, layout } = opts
  const all = layout.all
  const used = new Set(spec.map(normalizeFooterGroup).filter(Boolean))
  const available = [...all.keys()].filter((name) => name !== "sep")
  const candidates = new Set([...used, ...layout.defaults, ...available, "*"])
  const items: ToggleItem[] = [...candidates].map((group) => {
    const names = group.split(" ")
    const unknown = names.filter((name) => name !== "*" && !all.has(name))
    let desc = all.get(group)?.desc ?? group
    if (group === "*") desc = "All other registered footer widgets"
    else if (names.length > 1) desc = "Widget group; moves and toggles as a unit"
    if (unknown.length)
      desc = `Unknown footer widgets: ${unknown.join(", ")}. Is their plugin loaded?`
    return { desc, enabled: used.has(group), name: group, text: group }
  })

  const [ordered, setOrdered] = signal(items)
  const selected = () => ordered().flatMap((item) => (item.enabled && item.name ? [item.name] : []))
  const preview = () => opts.preview(selected())
  let moved: ToggleItem | undefined
  const ref = createRef<Select<ToggleItem>>(undefined, {
    onSet: (select) => {
      select.on("changed", () => {
        if (!moved) return
        const results = unwrap(select.state.items)
        const current = ordered()
        if (results.length !== current.length || results.some((item, i) => item !== current[i]))
          return
        const target = moved
        moved = undefined
        select.active = results.indexOf(target)
      })
    },
  })
  const move = (select: Select<ToggleItem>, delta: number) => {
    const active = select.item
    if (!active) return
    const next = [...ordered()]
    const index = next.indexOf(active)
    const target = index + delta
    if (index === -1 || target < 0 || target >= next.length) return
    next.splice(index, 1)
    next.splice(target, 0, active)
    moved = active
    setOrdered(next)
    preview()
  }

  await layout.app.pick({
    actions: {
      "layout.down": {
        desc: "Move widget down",
        fn: ({ node: select }) => move(select, 1),
        keys: ["ctrl-down", "ctrl-j"],
        priority: 10,
      },
      "layout.toggle": {
        desc: "Toggle widget or group",
        fn: ({ node: select }) => {
          const active = select.item
          if (!active) return
          active.enabled = !active.enabled
          select.invalidate()
          preview()
        },
        keys: ["tab", "enter"],
        priority: 10,
      },
      "layout.up": {
        desc: "Move widget up",
        fn: ({ node: select }) => move(select, -1),
        keys: ["ctrl-up", "ctrl-k"],
        priority: 10,
      },
    },
    filter: false,
    items: ordered,
    maxHeight: layout.app.$.ui.listHeight,
    multi: { action: false },
    ref,
    sort: false,
    title: "Pick Widgets",
    whichKey: true,
  })
  return selected()
}

export async function pickTools(value: string[] | undefined, app: App): Promise<string[]> {
  const items: ToggleItem[] = []
  const tools = await app.ctx.tools()
  const available = await tools.load(tools.list())
  const defaults = new Set(tools.defaults)
  const used = new Set([...tools.resolve(value ?? ["*"]), ...tools.missing(value ?? ["*"])])
  const seen = new Set<string>()
  const all = new Set(used)

  for (const tool of available) {
    all.add(tool.name)
    const enabled = used.has(tool.name)
    if (enabled) seen.add(tool.name)
    items.push({
      desc: tool.desc,
      enabled,
      name: tool.name,
      text: tool.name,
    })
  }

  for (const name of used) {
    if (seen.has(name)) continue
    items.unshift({
      desc: "Unknown tool. Has the plugin that provided this tool been removed?",
      enabled: true,
      name,
      text: name,
    })
  }

  await app.pick({
    details: "Toggle tools to enable or disable them.",
    items,
    maxHeight: app.$.ui.listHeight,
    multi: true,
    title: "Pick Tools",
  })

  const ret: string[] = []
  const enabled = new Set(
    items.filter((item) => item.enabled && item.name).map((item) => item.name as string)
  )
  if (enabled.size === 0) {
    // If no tools are enabled, return an empty list.
  } else if (enabled.size === defaults.size && enabled.isSubsetOf(defaults)) ret.push("*")
  else {
    ret.push("*")
    for (const name of all) {
      const use = enabled.has(name)
      if (!use && defaults.has(name)) ret.push(`-${name}`)
      else if (use && !defaults.has(name)) ret.push(`+${name}`)
    }
  }
  return ret
}

export async function pickSessionTree(
  value: undefined | SessionTreeSection[],
  app: App
): Promise<SessionTreeSection[]> {
  const enabled: SessionTreeSection[] = value ?? defaultSettings.ui.sessionTree
  const all: ResolvedConfig["ui"]["sessionTree"] = ["assistant", "reasoning", "tools", "system"]
  const items: ToggleItem[] = all.map((name) => ({
    desc: `Show ${name} in the session tree`,
    enabled: enabled.includes(name),
    name,
    text: name,
  }))
  await app.pick({
    details: "Toggle sections to show or hide them in the session tree.",
    items,
    maxHeight: app.$.ui.listHeight,
    multi: true,
    title: "Pick Session Tree Sections",
  })
  return items
    .filter((item) => item.enabled && item.name)
    .map((item) => item.name as SessionTreeSection)
}

export async function editConfig(app: App, opts: { scope?: "user" | "project" } = {}) {
  const scope = opts.scope ?? "user"
  const config = app.config[scope]

  function option<T extends ConfigProp>(item: OptionOpts<T>): ConfigItem<T> {
    const def = (
      item.inherit ? undefined : propGet(defaultSettings as Config, item.prop)
    ) as ConfigValue<T>
    if (def !== undefined && item.options && item.options.find((o) => is(o, def)) === undefined)
      throw new Error(
        `Default value ${inspect(def)} not in options for ${inspect(item.prop)}\n${inspect(item.options)}`
      )
    let value = config.get(item.prop) ?? def
    const options = item.options

    let t = item.toggle
    t ??= options
      ? () => {
          const idx = value === undefined ? -1 : options.findIndex((o) => is(o, value))
          value = options[(idx + 1) % options.length]
          const notif = item.notify?.(value)
          if (notif) app.notify(notif, { level: "info" })
        }
      : undefined
    if (!t) throw new Error(`Options must be provided for ${inspect(item.prop)}`)

    return {
      text: item.name,
      ...item,
      get default() {
        return def
      },
      initial: value,
      toggle: t,
      get value(): ConfigValue<T> | undefined {
        return value
      },
      set value(v: ConfigValue<T>) {
        value = v
      },
    }
  }

  function toggle<T extends ConfigProp<boolean>>(item: ToggleOpts<T>): ConfigItem<T, boolean> {
    return option<T>({ ...item, options: [true, false] } as unknown as OptionOpts<T>) as ConfigItem<
      T,
      boolean
    >
  }

  const items: ConfigItem<ConfigProp, any>[] = [
    option({
      desc: "Default reasoning effort",
      name: "Reasoning Effort",
      options: REASONING_EFFORTS,
      prop: ["reasoning"],
    }),
    option({
      desc: "Default model to use for the agent",
      name: "Model",
      prop: ["model"],
      async toggle() {
        const { pickModel } = await import("./model.ts")
        const model = await pickModel(app)
        if (model) this.value = model.id
      },
    }),
    option({
      desc: "Enabled tools for the agent",
      name: "Tools",
      prop: ["tools"],
      async toggle() {
        this.value = await pickTools(this.value, app)
      },
    }),
    option({
      desc: "Provider that receives web search queries; unset uses the configured defaults",
      // Explicit auto can override an inherited backend; reset clears the override.
      inherit: true,
      name: "Search Backend",
      prop: ["search", "provider"],
      async toggle() {
        const choices = [
          {
            desc: "Select a built-in backend based on available API keys",
            id: "auto",
            text: "auto",
          },
          ...searchRegistry
            .keys()
            .toSorted()
            .map((id) => {
              const { env } = searchRegistry.load(id)
              const envKey = env?.[0]
              return {
                desc: envKey ? `${envKey} (${process.env[envKey] ? "set" : "not set"})` : undefined,
                id,
                text: id,
              }
            }),
        ]
        const selected = await app.pick({
          active: choices.findIndex((item) => item.id === (this.value ?? "auto")),
          items: choices,
          maxHeight: app.$.ui.listHeight,
          title: "Search Backend",
        })
        if (selected) this.value = selected.id
      },
    }),
    option({
      desc: "Color theme for the UI",
      name: "Theme",
      prop: ["ui", "theme"],
      async toggle() {
        const { pickTheme } = await import("./themes.ts")
        const theme = await pickTheme(app)
        if (theme) this.value = theme
      },
    }),
    option({
      desc: "Widgets to show in the left side of the footer",
      name: "Footer Left",
      prop: ["ui", "footer", "left"],
      async toggle() {
        this.value = await pickLayout({
          layout: new FooterLayout(app),
          preview: (left) => (app.state.footer = { ...app.state.footer, left }),
          spec: this.value ?? defaultSettings.ui.footer.left,
        })
      },
    }),
    option({
      desc: "Widgets to show in the right side of the footer",
      name: "Footer Right",
      prop: ["ui", "footer", "right"],
      async toggle() {
        this.value = await pickLayout({
          layout: new FooterLayout(app),
          preview: (right) => (app.state.footer = { ...app.state.footer, right }),
          spec: this.value ?? defaultSettings.ui.footer.right,
        })
      },
    }),
    option({
      desc: "Widgets to show in the header",
      name: "Header",
      prop: ["ui", "header"],
      async toggle() {
        this.value = await pickLayout({
          layout: new HeaderLayout(app),
          preview: (header) => (app.state.header = header),
          spec: this.value ?? defaultSettings.ui.header,
        })
      },
    }),
    option({
      desc: "Syntax highlighting theme; auto follows the UI theme or generates from its syntax colors",
      name: "Shiki Theme",
      prop: ["ui", "shiki"],
      async toggle() {
        const { shikiThemes } = await import("@zaly/tui/shiki")
        const themes = await shikiThemes()
        const choices = [
          {
            desc: "Follow the UI theme or generate from its syntax colors",
            id: "auto" as const,
            text: "auto",
          },
          ...themes.map(({ id, name }) => ({ desc: name, id, text: id })),
        ]
        const selected = await app.pick({
          active: choices.findIndex((item) => item.id === this.value),
          items: choices,
          maxHeight: app.$.ui.listHeight,
          title: "Shiki Theme",
        })
        if (selected) this.value = selected.id
      },
    }),
    option({
      desc: "The fullscreen renderer enables mouse support and a fixed footer, but looses native scrollback and search. (requires restart)",
      name: "Terminal Renderer",
      notify: () => "Restart `zaly` for the new terminal renderer to take effect.",
      options: ["scrollback", "fullscreen"],
      prop: ["ui", "renderer"],
    }),
    option({
      desc: "Visible sections in the session tree",
      name: "Session Tree",
      prop: ["ui", "sessionTree"],
      async toggle() {
        this.value = await pickSessionTree(this.value, app)
      },
    }),
    // option({
    //   desc: "Manage Resources",
    //   name: "Resources",
    //   prop: ["resources"],
    //   async toggle() {
    //     const { pickResources } = await import("./resources.ts")
    //     await pickResources(app, { scope: opts.scope })
    //   },
    // }),
    toggle({
      desc: "Render images, if supported by the terminal",
      name: "Show Images",
      prop: ["ui", "images"],
    }),
    option({
      desc: "Make the background transparent",
      name: "Transparent Background",
      prop: ["ui", "transparent"],
      async toggle() {
        this.value = !this.value
        app.renderer.transparent = this.value
      },
    }),
    toggle({
      desc: "Copy selected text to clipboard (only relevant for fullscreen mode)",
      name: "Copy on Select",
      prop: ["ui", "copyOnSelect"],
    }),
    option({
      desc: "Maximum number of visible rows in selection lists, like pickers and autocomplete",
      name: "List Height",
      options: [10, 20, 30, 40],
      prop: ["ui", "listHeight"],
    }),
    option({
      desc: "Maximum number of visible rows for trees, like the session and resources tree",
      name: "Tree Height",
      options: [10, 20, 30, 40],
      prop: ["ui", "treeHeight"],
    }),
    toggle({
      desc: "Vim mode",
      name: "Vim Mode",
      prop: ["vim", "enabled"],
    }),
    toggle({
      desc: "Vim mode: optional QOL mappings",
      name: "Vim Extras",
      prop: ["vim", "extras"],
    }),
    option({
      desc: "Vim mode: default register policy",
      name: "Vim Clipboard",
      options: ["", "unnamedplus"],
      prop: ["vim", "opt", "clipboard"],
    }),
    option({
      desc: "Permissions preset to use",
      name: "Permissions Preset",
      options: ["readonly", "permissive", "yolo"],
      prop: ["permissions", "preset"],
    }),
    toggle({
      desc: "Allow skills to be used by the agent",
      name: "Enable Skills",
      prop: ["skills", "enabled"],
    }),
    toggle({
      desc: "Show skill actions",
      name: "Show Skill Actions",
      prop: ["skills", "actions"],
    }),
    option({
      desc: "Prefix for skill actions",
      name: "Skill Action Prefix",
      options: ["skill:", "", "sk:"],
      prop: ["skills", "actionPrefix"],
    }),
    option({
      desc: "Prefix for command actions",
      name: "Command Action Prefix",
      options: ["", "cmd:", "command:"],
      prop: ["commands", "actionPrefix"],
    }),
    toggle({
      desc: "Allow bash execution in commands",
      name: "Allow Bash in Commands",
      prop: ["commands", "bash"],
    }),
    toggle({
      desc: "Allow js expressions in command templates",
      name: "Allow JS Expressions in Commands",
      prop: ["commands", "expr"],
    }),
    toggle({
      desc: "Enable automatic compaction when context is full",
      name: "Auto Compaction",
      prop: ["compaction", "enabled"],
    }),
    toggle({
      desc: "Start compaction early without pausing the foreground agent",
      name: "Background Compaction",
      prop: ["compaction", "backgroundEnabled"],
    }),
    option({
      desc: "Context usage at which background compaction starts",
      name: "Background Compaction Threshold",
      options: [0.7, 0.75, 0.8, 0.85, 0.9],
      prop: ["compaction", "backgroundThreshold"],
      render: renderPct,
    }),
    option({
      desc: "Existing messages up to this many tokens will be preserved in the context",
      name: "Compaction Keep Tokens",
      options: [10_000, 20_000, 30_000, 40_000],
      prop: ["compaction", "keepTokens"],
    }),
    option({
      desc: "Reasoning effort for the compaction summary",
      name: "Compaction Reasoning Effort",
      options: REASONING_EFFORTS,
      prop: ["compaction", "reasoning"],
    }),
    option({
      desc: "Maximum number of tokens to use for the generated summary",
      name: "Compaction Summary Tokens",
      options: [5000, 10_000, 20_000],
      prop: ["compaction", "summaryTokens"],
    }),
    option({
      desc: "Context usage at which the agent waits for compaction",
      name: "Compaction Blocking Threshold",
      options: [0.75, 0.85, 0.95],
      prop: ["compaction", "threshold"],
      render: renderPct,
    }),
    toggle({
      desc: "Whether to enable masking",
      name: "Enable Masking",
      prop: ["masking", "enabled"],
    }),
    option({
      desc: "Minimum number of tokens to keep in the tail of the conversation, regardless of score",
      name: "Masking Keep Turns",
      options: [10, 20, 30, 40],
      prop: ["masking", "keepTurns"],
    }),
    option({
      desc: "How far above the target ratio to trigger a new masking pass",
      name: "Masking Delta",
      options: [0.1, 0.25, 0.5],
      prop: ["masking", "delta"],
      render: renderPct,
    }),
    option({
      desc: "Target ratio of used/limit tokens to reach by masking",
      name: "Masking Target",
      options: [0.25, 0.5, 0.75],
      prop: ["masking", "target"],
      render: renderPct,
    }),
    option({
      desc: "Don't mask tool-result parts whose original content is shorter than this (estimated tokens)",
      name: "Masking Min Tokens",
      options: [10, 50, 100, 200],
      prop: ["masking", "minTokens"],
    }),
  ]

  await app.pick({
    actions: {
      "config.reset": {
        desc: "Reset a config option",
        fn: ({ node: select }) => {
          const active = select.item
          if (!active) return
          active.value = active.default
          const [section, key, side] = active.prop
          if (section === "ui" && key === "footer" && (side === "left" || side === "right")) {
            app.state.footer = { ...app.state.footer, [side]: defaultSettings.ui.footer[side] }
          }
          if (section === "ui" && key === "header") {
            app.state.header = defaultSettings.ui.header
          }
          select.invalidate()
        },
        keys: ["ctrl-x"],
        priority: 10,
      },
      "config.toggle": {
        desc: "Toggle a config option",
        fn: ({ node: select }) => {
          const active = select.item
          if (!active) return
          void (async () => {
            await active.toggle()
            select.invalidate()
          })()
        },
        keys: ["tab", "enter"],
        priority: 10,
      },
    },
    items,
    render: renderer(),
    title: `Edit ${scope} config`,
    whichKey: true,
  })

  let changed = false
  for (const item of items) {
    if (is(item.value, item.initial)) continue
    // oxlint-disable-next-line no-await-in-loop
    await config.set(item.prop, is(item.value, item.default) ? undefined : item.value)
    changed = true
  }
  if (!changed) return
  app.notify(`Updated ${scope} config.`, { level: "success" })
  await app.reload()
}
