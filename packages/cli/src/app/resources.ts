import type { ResourceFilter, ResourcePack, ResourcePackFilter, ResourceType } from "@zaly/config"
import type { AnyStyle, RenderCtx } from "@zaly/tui"
import type { Option } from "@zaly/tui/widgets/select"
import type { TreeItem } from "@zaly/tui/widgets/tree"
import type { App } from "./app.ts"

import { RESOURCE_TYPES } from "@zaly/config"
import { prettyPath } from "@zaly/shared"
import { capitalize } from "@zaly/tui/text"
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
    | { kind: "resource" | "config"; path: string }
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
      return this.children?.some((c) => c.kind !== "config" && c.enabled) ?? false
    },
    set enabled(value: boolean) {
      const current = this.enabled
      if (current === value) return
      for (const child of this.children ?? []) {
        if (child.kind !== "config") child.enabled = value
      }
    },
    icon(color: AnyStyle, ctx: RenderCtx) {
      const s = ctx.style
      const children = this.children?.filter((c) => c.kind !== "config") ?? []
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
  config?: { path: string; hash: string }
}

class Resources {
  #packs = new Map<ResourcePack, PackState>()
  constructor(public app: App) {}

  async packResources(pack: ResourcePack, type: ResourceType): Promise<ResourceItem[]> {
    return this.packItems(pack, await pack.all(type), type)
  }

  packItems(pack: ResourcePack, all: Map<string, boolean>, type?: ResourceType): ResourceItem[] {
    if (!all.size) return []
    const group: PackState = this.#packs.get(pack) ?? { next: new Map(), prev: new Map() }
    this.#packs.set(pack, group)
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
      kind: type ? ("resource" as const) : ("config" as const),
      path,
      render(ctx: RenderCtx) {
        const s = ctx.style
        let name = type ? prettyPath(path, `${pack.dir}/${type}`) : "config.json"
        if (type === "skills") name = dirname(name)
        else if (type === "commands") name = basename(name, ".md")
        const ref = this.enabled ? "mdListChecked" : "mdListUnchecked"
        const marker = s.add(ref)(this.enabled ? icons.checked : icons.unchecked)
        const hint = type ? "" : s.muted(" (applies settings and installs declared packs)")
        return `${marker} ${this.enabled ? name : s.muted(name)}${hint}`
      },
      text: path,
    }))
  }

  async packTypes(pack: ResourcePack): Promise<ResourceItem[]> {
    const types: ResourceItem[] = []
    await Promise.all(
      RESOURCE_TYPES.map(async (type) => {
        const children = await this.packResources(pack, type)
        if (!children.length) return
        types.push(
          resourceGroup({
            children,
            enabled: true,
            kind: "type" as const,
            render(ctx: RenderCtx) {
              const s = ctx.style
              const enabled = this.enabled
              return `${this.icon?.("primary", ctx)} ${s[enabled ? "primary" : "muted"](capitalize(type))}`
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
    const children = await this.packTypes(pack)
    const config = pack.scope === "user" ? undefined : this.app.ctx.config[pack.scope]
    if (!pack.isPlugin() && config?.dir === pack.dir && config.revision) {
      children.unshift(...this.packItems(pack, new Map([[config.path, config.approved]])))
      const state = this.#packs.get(pack)!
      state.config = { hash: config.revision, path: config.path }
    }
    if (!children.length) return
    return resourceGroup({
      children,
      enabled: true,
      kind: "pack" as const,
      pack,
      render(ctx: RenderCtx) {
        const s = ctx.style
        const name = pack.plugin?.uri ?? prettyPath(pack.dir)
        return `${this.icon?.("accent", ctx)} ${s.title(name)} ${s.muted(`[${pack.scope}]`)}`
      },
      text: pack.dir,
    })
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
      const changed =
        state.prev.size !== state.next.size ||
        [...state.prev.entries()].some(([path, enabled]) => state.next.get(path) !== enabled)
      if (!changed) continue
      const total = state.next.size
      const all = [...state.next.keys()]
      const enabled = all
        .filter((path) => state.next.get(path))
        .map((path) => path.slice(pack.dir.length + 1))
      const disabled = all
        .filter((path) => !state.next.get(path))
        .map((path) => path.slice(pack.dir.length + 1))

      let filter: ResourceFilter = {}
      if (pack.filter.default === false) filter = { include: enabled }
      else if (total === enabled.length) filter = {}
      else if (enabled.length === 0) filter = { enabled: false }
      else if (enabled.length < total / 2) {
        filter = { include: enabled }
      } else {
        filter = { exclude: disabled }
      }
      if (state.config && state.next.get(state.config.path)) filter.configHash = state.config.hash
      // oxlint-disable-next-line no-await-in-loop
      await pack.updateFilter(filter)
      reload = true
    }
    if (reload) await this.app.reload()
  }
}

export async function notifyProjectResources(app: App) {
  const config = app.ctx.config
  const saved = config.user.$.resources ?? {}
  const packs = config.resources.list({ scope: "project" })
  const project = config.project
  const pack = packs.find((p) => !p.isPlugin() && p.dir === project.dir)
  const approvedHash = pack && saved[pack.id]?.configHash
  if (project.revision && approvedHash && project.revision !== approvedHash) {
    app.notify(
      "Project settings changed and were not loaded. Run `/resources -p` to review and approve `config.json` again.",
      { level: "warn" }
    )
    return
  }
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
