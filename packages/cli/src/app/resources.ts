import type {
  PluginPack,
  ResourceFilter,
  ResourcePack,
  ResourcePackFilter,
  ResourceType,
} from "@zaly/config"
import type { AnyStyle, RenderCtx } from "@zaly/tui"
import type { Option } from "@zaly/tui/widgets/select"
import type { App } from "./app.ts"

import { RESOURCE_TYPES } from "@zaly/config"
import { homePath, prettyPath } from "@zaly/shared"
import { signal } from "@zaly/tui"
import { capitalize } from "@zaly/tui/text"
import { basename, dirname } from "pathe"

type ResourceItem = Option & {
  render: (ctx: RenderCtx) => string
  icon?: (color: AnyStyle, ctx: RenderCtx) => string
  enabled?: boolean
  iconOffset?: number
  children?: ResourceItem[]
} & (
    | { kind: "root" | "project" | "user" | "packs" }
    | { kind: "pack"; pack: ResourcePack }
    | { kind: "type"; type: ResourceType }
    | { kind: "resource"; path: string }
  )

const icons = {
  checked: "[x]",
  disabled: "○",
  enabled: "●",
  partial: "◓",
  unchecked: "[ ]",
}

function resourceGroup(item: ResourceItem): ResourceItem {
  return {
    ...item,
    get enabled() {
      return this.children?.some((c) => c.enabled) ?? false
    },
    set enabled(value: boolean) {
      const current = this.enabled
      if (current === value) return
      for (const child of this.children ?? []) {
        child.enabled = value
      }
    },
    icon(color: AnyStyle, ctx: RenderCtx) {
      const s = ctx.style
      const children = this.children ?? []
      const count = children.length
      const enabled = children.filter((c) => c.enabled).length
      return s.add(color)(
        // oxlint-disable-next-line no-nested-ternary
        enabled === count ? icons.enabled : enabled === 0 ? icons.disabled : icons.partial
      )
    },
  }
}

type PackState = {
  prev: Map<string, boolean>
  next: Map<string, boolean>
  enabled: boolean
  initial: boolean
  project: boolean
}

class Resources {
  #packs = new Map<ResourcePack, PackState>()
  #projectTrust?: boolean
  #previews = new Map<ResourcePack, (children: ResourceItem[]) => void>()
  #pending = Promise.resolve()
  constructor(public app: App) {}

  projectToggle(initial: boolean) {
    const [enabled, setEnabled] = signal(initial)
    const { trust } = this.app.ctx.flags
    const app = this.app
    return {
      enabled,
      set(value: boolean) {
        if (trust !== undefined) {
          app.notify(
            `Project trust is set by \`${trust ? "--trust" : "--no-trust"}\` for this run.`,
            {
              level: "warn",
            }
          )
          return
        }
        setEnabled(value)
      },
    }
  }

  async packResources(
    pack: ResourcePack,
    type: ResourceType,
    group: PackState
  ): Promise<ResourceItem[]> {
    const all = await pack.all(type)
    for (const [path, enabled] of all) {
      group.prev.set(path, enabled)
      group.next.set(path, enabled)
    }

    const { project, user } = this.app.ctx.config
    const root = pack.scope === "project" ? project.dir : user.dir
    const source = !pack.isPlugin() && pack.dir !== root ? homePath(pack.dir) : undefined

    return [...all.keys()].toSorted().map((path) => ({
      get enabled() {
        return group.next.get(path) ?? false
      },
      set enabled(value: boolean) {
        group.next.set(path, value)
      },
      kind: "resource" as const,
      path,
      render(ctx: RenderCtx) {
        const s = ctx.style
        let name = prettyPath(path, `${pack.dir}/${type}`)
        if (type === "skills") name = dirname(name)
        else if (type === "commands") name = basename(name, ".md")
        const ref = this.enabled ? "mdListChecked" : "mdListUnchecked"
        const marker = s.add(ref)(this.enabled ? icons.checked : icons.unchecked)
        const label = group.enabled && this.enabled ? name : s.muted(name)
        return `${marker} ${label}${source ? s.muted(` (${source})`) : ""}`
      },
      text: path,
    }))
  }

  async packTypes(pack: ResourcePack, group: PackState): Promise<ResourceItem[]> {
    const types: ResourceItem[] = []
    await Promise.all(
      RESOURCE_TYPES.map(async (type) => {
        const children = await this.packResources(pack, type, group)
        if (!children.length) return
        types.push(
          resourceGroup({
            children,
            enabled: true,
            kind: "type" as const,
            render(ctx: RenderCtx) {
              const s = ctx.style
              const enabled = this.enabled
              return `${this.icon?.("primary", ctx)} ${s[group.enabled && enabled ? "primary" : "muted"](capitalize(type))}`
            },
            text: type,
            type,
          })
        )
      })
    )
    return types
  }

  async pack(pack: ResourcePack, project = false): Promise<ResourceItem | undefined> {
    const initial = project ? this.app.ctx.config.trusted === true : pack.enabled
    const [enabled, setEnabled] = signal(initial)
    const state: PackState = {
      get enabled() {
        return enabled()
      },
      initial,
      next: new Map(),
      prev: new Map(),
      project,
    }
    const initialChildren = initial ? await this.packTypes(pack, state) : []
    if (!initialChildren.length && !pack.isPlugin() && (initial || project)) return
    const [children, setChildren] = signal(initialChildren)
    if (!initial) this.#previews.set(pack, setChildren)
    this.#packs.set(pack, state)
    return {
      get children() {
        return state.enabled ? children() : []
      },
      get enabled() {
        return project ? undefined : state.enabled
      },
      set enabled(value: boolean | undefined) {
        if (!project && value !== undefined) setEnabled(value)
      },
      iconOffset: 1,
      kind: "pack",
      pack,
      render(ctx: RenderCtx) {
        const s = ctx.style
        const name = pack.plugin?.uri ?? prettyPath(pack.dir)
        if (project) return s.title(name)
        const marker = state.enabled
          ? s.mdListChecked(icons.checked)
          : s.mdListUnchecked(icons.unchecked)
        return `${marker} ${s.title(name)}`
      },
      text: pack.plugin?.uri ?? pack.dir,
    }
  }

  async tree(filter?: ResourcePackFilter): Promise<ResourceItem> {
    const config = this.app.ctx.config
    const packs = config.resources.list(filter)
    const project = packs.find(
      (p) => p.scope === "project" && !p.isPlugin() && p.dir === config.project.dir
    )
    const children: ResourceItem[] = []
    const root: ResourceItem = {
      children,
      enabled: true,
      kind: "root",
      render: (ctx: RenderCtx) => ctx.style.title("Resources"),
      text: "Resources",
    }
    const items = await Promise.all(packs.map((pack) => this.pack(pack, pack === project)))
    const sources = (scope: ResourcePack["scope"]): ResourceItem[] => {
      const declared: ResourceItem[] = []
      const disabled: ResourceItem[] = []
      const loose = new Map<ResourceType, ResourceItem>()
      for (const item of items) {
        if (item?.kind !== "pack" || item.pack.scope !== scope) continue
        if (item.pack.isPlugin()) {
          declared.push(item)
        } else if (item.enabled === false) {
          disabled.push(item)
        } else {
          for (const group of item.children ?? []) {
            if (group.kind !== "type") continue
            const existing = loose.get(group.type)
            if (existing) existing.children?.push(...(group.children ?? []))
            else loose.set(group.type, group)
          }
        }
      }
      const groups = RESOURCE_TYPES.flatMap((type) => loose.get(type) ?? [])
      if (declared.length) {
        groups.push(
          resourceGroup({
            children: declared,
            kind: "packs",
            render(ctx) {
              const s = ctx.style
              return `${this.icon?.("primary", ctx)} ${s[this.enabled ? "primary" : "muted"]("Packs")}`
            },
            text: "Packs",
          })
        )
      }
      return [...groups, ...disabled]
    }
    if (filter?.scope !== "user") {
      const projectChildren = sources("project")
      const initial = config.trusted === true
      const toggle = this.projectToggle(initial)
      const setTrust = (value: boolean) => {
        toggle.set(value)
        const enabled = toggle.enabled()
        this.#projectTrust = enabled === initial ? undefined : enabled
      }
      children.push({
        get children() {
          return toggle.enabled() ? projectChildren : []
        },
        get enabled() {
          return toggle.enabled()
        },
        set enabled(value: boolean) {
          setTrust(value)
        },
        iconOffset: 1,
        kind: "project",
        render({ style }) {
          const marker = this.enabled
            ? style.mdListChecked(icons.checked)
            : style.mdListUnchecked(icons.unchecked)
          return `${marker} ${style.accent.bold("Project")}`
        },
        text: "Project",
      })
    }
    if (filter?.scope !== "project") {
      children.push({
        children: sources("user"),
        iconOffset: 1,
        kind: "user",
        render: ({ style }) => `${style.mdListChecked(icons.checked)} ${style.accent.bold("User")}`,
        text: "User",
      })
    }
    return root
  }

  toggle(item: ResourceItem): Promise<void> {
    if (item.enabled === undefined) return Promise.resolve()
    const enabled = !item.enabled
    item.enabled = enabled
    if (!enabled) return Promise.resolve()
    const items = item.kind === "packs" ? (item.children ?? []) : [item]
    const previews = items.filter((row) => row.kind === "pack" && this.#previews.has(row.pack))
    if (!previews.length) return Promise.resolve()
    this.#pending = this.#pending.then(() => this.#preview(previews))
    return this.#pending
  }

  async #preview(items: ResourceItem[]) {
    const pending = items.flatMap((item) => {
      if (item.kind !== "pack" || !item.enabled) return []
      const setChildren = this.#previews.get(item.pack)
      return setChildren ? [{ item, pack: item.pack, setChildren }] : []
    })
    if (!pending.length) return
    const { ctx } = this.app
    const ok = await ctx.logger.try(async () => {
      const declared = pending
        .map(({ pack }) => pack)
        .filter((pack): pack is PluginPack => pack.isPlugin())
      if (declared.length) {
        const { installPackFiles } = await import("./packs.ts")
        await installPackFiles(this.app, declared)
      }
      await Promise.all(
        pending.map(async ({ pack, setChildren }) => {
          pack.refresh()
          setChildren(await this.packTypes(pack, this.#packs.get(pack)!))
          this.#previews.delete(pack)
        })
      )
      return true
    }, "packs")
    if (!ok) {
      for (const { item, pack } of pending) {
        if (this.#previews.has(pack)) item.enabled = false
      }
      this.app.notify("Failed to prepare pack resources.", { level: "warn" })
    }
  }

  async save() {
    await this.#pending
    let reload = false
    for (const [pack, state] of this.#packs.entries()) {
      const selectionChanged = [...state.prev].some(
        ([path, enabled]) => state.next.get(path) !== enabled
      )
      if (!selectionChanged && state.initial === state.enabled) continue
      const filter: ResourceFilter = { ...pack.filter, enabled: state.enabled }
      if (state.project && state.initial === state.enabled) {
        filter.enabled = this.app.ctx.config.user.$.resources?.[pack.id]?.enabled
      }
      if (selectionChanged) {
        const include: string[] = []
        const exclude: string[] = []
        for (const [path, enabled] of state.next) {
          ;(enabled ? include : exclude).push(path.slice(pack.dir.length + 1))
        }
        delete filter.include
        delete filter.exclude
        if (filter.default === false || include.length <= exclude.length) filter.include = include
        else if (exclude.length) filter.exclude = exclude
      }
      if (pack.scope === "project" && !pack.isPlugin()) delete filter.default
      // oxlint-disable-next-line no-await-in-loop
      await pack.updateFilter(filter)
      reload = true
    }
    if (this.#projectTrust !== undefined) {
      await saveProjectTrust(this.app, this.#projectTrust)
      reload = true
    }
    if (reload) await this.app.reload()
  }
}

async function saveProjectTrust(app: App, trusted: boolean) {
  const { project, user } = app.ctx.config
  const id = homePath(project.dir)
  await user.update((config) => ({
    ...config,
    resources: { ...config?.resources, [id]: { ...config?.resources?.[id], enabled: trusted } },
  }))
}

export async function confirmProjectTrust(app: App) {
  if (app.ctx.config.trusted !== undefined || app.$.trust !== "ask") return false
  if (app.isExiting()) return false
  const trusted = await app.ctx.confirm({
    default: false,
    details:
      "Zaly will apply this project's configuration, including future changes. Unselected resources stay disabled.",
    prompt: "Trust this project?",
  })
  if (trusted === undefined || app.isExiting()) return false
  await saveProjectTrust(app, trusted)
  return trusted
}

export async function notifyProjectResources(app: App) {
  const config = app.ctx.config
  const saved = config.user.$.resources ?? {}
  const packs = config.resources.list({ scope: "project" })
  if (packs.some((p) => Object.hasOwn(saved, p.id))) return

  const resources = new Resources(app)
  const items = await Promise.all(
    packs.map((pack) => resources.pack(pack, pack.dir === config.project.dir && !pack.isPlugin()))
  )
  if (
    items.some(
      (item) => Boolean(item?.children?.length) || (item?.kind === "pack" && item.pack.isPlugin())
    )
  ) {
    app.notify(
      "This project provides Zaly settings or resources. Run `/resources -p` to choose what to enable.",
      {
        level: "info",
      }
    )
  }
}

export async function pickResources(app: App, opts: ResourcePackFilter = {}) {
  const resources = new Resources(app)
  const root = await resources.tree(opts)
  if (!root.children?.length) {
    app.notify(`No ${opts.scope ? `**${opts.scope}** ` : ""}resources found.`, {
      level: "warn",
      title: "Resources",
    })
    return
  }
  await app.pick({
    actions: {
      "resources.toggle": {
        desc: "Toggle item",
        fn: ({ node }) => {
          const item = node.item
          if (item?.kind === "user") {
            app.notify("Toggle user resources individually.", { level: "info" })
            return
          }
          if (item?.enabled === undefined) return
          const pending = resources.toggle(item)
          node.invalidate()
          return pending
        },
        keys: ["tab", "enter"],
        priority: 10,
      },
    },
    maxHeight: app.$.ui.treeHeight,
    render: (item, ctx) => item.render(ctx),
    title: `Manage ${opts.scope ?? "all"} resources`,
    tree: root,
    whichKey: true,
  })
  await resources.save()
}
