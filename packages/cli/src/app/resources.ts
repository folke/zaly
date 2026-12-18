import type { ResourceFilter, ResourcePack, ResourcePackFilter, ResourceType } from "@zaly/config"
import type { AnyStyle, RenderCtx } from "@zaly/tui"
import type { Option } from "@zaly/tui/widgets/select"
import type { TreeItem } from "@zaly/tui/widgets/tree"
import type { App } from "./app.ts"

import { RESOURCE_TYPES } from "@zaly/config"
import { homePath, prettyPath } from "@zaly/shared"
import { capitalize } from "@zaly/tui/text"
import { stat } from "node:fs/promises"
import { basename, dirname } from "pathe"

type ResourceItem = Option & {
  render: (ctx: RenderCtx) => string
  icon?: (color: AnyStyle, ctx: RenderCtx) => string
  enabled: boolean
  children?: ResourceItem[]
} & (
    | { kind: "root" }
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
}

class Resources {
  #packs = new Map<ResourcePack, PackState>()
  constructor(public app: App) {}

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
        return `${marker} ${group.enabled && this.enabled ? name : s.muted(name)}`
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

  async pack(pack: ResourcePack): Promise<ResourceItem | undefined> {
    const state: PackState = {
      enabled: pack.enabled,
      initial: pack.enabled,
      next: new Map(),
      prev: new Map(),
    }
    const children = await this.packTypes(pack, state)
    const project = this.app.ctx.config.project
    const isProjectConfig = pack.scope === "project" && !pack.isPlugin() && project.dir === pack.dir
    if (
      !children.length &&
      !pack.isPlugin() &&
      !(isProjectConfig && (await hasProjectConfig(project.path)))
    )
      return
    this.#packs.set(pack, state)
    return {
      children,
      get enabled() {
        return state.enabled
      },
      set enabled(value: boolean) {
        state.enabled = value
      },
      kind: "pack",
      pack,
      render(ctx: RenderCtx) {
        const s = ctx.style
        const name = pack.plugin?.uri ?? prettyPath(pack.dir)
        const marker = state.enabled
          ? s.mdListChecked(icons.checked)
          : s.mdListUnchecked(icons.unchecked)
        return `${marker} ${s.title(name)} ${s.muted(`[${pack.scope}]`)}`
      },
      text: pack.plugin?.uri ?? pack.dir,
    }
  }

  async tree(filter?: ResourcePackFilter): Promise<ResourceItem> {
    const packs = this.app.ctx.config.resources.list(filter)
    const root: ResourceItem = {
      children: [],
      enabled: true,
      kind: "root",
      render: (ctx: RenderCtx) => ctx.style.title("Resources"),
      text: "Resources",
    }
    const items = await Promise.all(packs.map((pack) => this.pack(pack)))
    root.children = items.filter((item): item is TreeItem<ResourceItem> => !!item)
    return root
  }

  async save() {
    let reload = false
    for (const [pack, state] of this.#packs.entries()) {
      const selectionChanged = [...state.prev].some(
        ([path, enabled]) => state.next.get(path) !== enabled
      )
      if (!selectionChanged && state.initial === state.enabled) continue
      const filter: ResourceFilter = { ...pack.filter, enabled: state.enabled }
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
      if (pack.scope === "project") delete filter.default
      // oxlint-disable-next-line no-await-in-loop
      await pack.updateFilter(filter)
      reload = true
    }
    if (reload) await this.app.reload()
  }
}

async function hasProjectConfig(path: string) {
  const file = await stat(path).catch(() => undefined)
  return file?.isFile() ?? false
}

export async function confirmProjectTrust(app: App) {
  const { project, user } = app.ctx.config
  const id = homePath(project.dir)
  if (user.$.resources?.[id]?.enabled !== undefined || !(await hasProjectConfig(project.path)))
    return false
  if (app.isExiting()) return false
  const trusted = await app.ctx.confirm({
    default: false,
    details:
      "Zaly will apply this project's configuration, including future changes. Unselected resources stay disabled.",
    prompt: "Trust this project?",
  })
  if (trusted === undefined || app.isExiting()) return false
  await user.update((config) => ({
    ...config,
    resources: { ...config?.resources, [id]: { ...config?.resources?.[id], enabled: trusted } },
  }))
  return trusted
}

export async function notifyProjectResources(app: App) {
  const config = app.ctx.config
  const saved = config.user.$.resources ?? {}
  const packs = config.resources.list({ scope: "project" })
  if (packs.some((p) => Object.hasOwn(saved, p.id))) return

  const root = await new Resources(app).tree({ scope: "project" })
  if (root.children?.length) {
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
    maxHeight: app.$.ui.treeHeight,
    multi: { render: false },
    render: (item, ctx) => item.render(ctx),
    title: `Manage ${opts.scope ?? "all"} resources`,
    tree: root,
    whichKey: true,
  })
  await resources.save()
}
