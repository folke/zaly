import type { ResourceFilter, ResourcePack, ResourceType } from "@zaly/config"
import type { App } from "../app.ts"
import type { ResourceItem } from "./items.ts"

import { RESOURCE_TYPES } from "@zaly/config"
import { homePath, prettyPath } from "@zaly/shared"
import { signal } from "@zaly/tui"
import { capitalize } from "@zaly/tui/text"
import { basename, dirname } from "pathe"
import { icons, resourceGroup } from "./items.ts"
import { looseSelectionFilter, selectionFilter } from "./selection.ts"

export class PackEntry {
  #before = new Map<string, boolean>()
  #selection = new Map<string, boolean>()
  #children = signal<ResourceItem[]>([])
  #enabled = signal(false)
  #update = signal<boolean | undefined>(undefined)
  #preview: boolean
  #initial: boolean
  #projectRoot: boolean

  constructor(
    private app: App,
    public pack: ResourcePack,
    opts: { projectRoot?: boolean } = {}
  ) {
    this.#projectRoot = opts.projectRoot ?? false
    this.#initial = this.#projectRoot ? app.ctx.config.trusted === true : pack.enabled
    this.#preview = !this.#initial
    this.#enabled.set(this.#initial)
  }

  get enabled() {
    return this.#enabled.get()
  }

  set enabled(value: boolean) {
    this.#enabled.set(value)
  }

  get needsPreview() {
    return this.enabled && this.#preview
  }

  async resources(type: ResourceType): Promise<ResourceItem[]> {
    const all = await this.pack.all(type)
    for (const [path, enabled] of all) {
      if (!this.#before.has(path)) {
        this.#before.set(path, enabled)
        this.#selection.set(path, enabled)
      }
    }
    const { pack } = this
    const root = this.app.ctx.config[pack.scope].dir
    const source = !pack.isPlugin() && pack.dir !== root ? homePath(pack.dir) : undefined
    const selection = this.#selection
    const enabled = () => this.enabled
    return [...all.keys()].toSorted().map((path) => ({
      get enabled() {
        return selection.get(path) ?? false
      },
      set enabled(value: boolean) {
        selection.set(path, value)
      },
      kind: "resource",
      path,
      render({ style: s }) {
        let name = prettyPath(path, `${pack.dir}/${type}`)
        if (type === "skills") name = dirname(name)
        else if (type === "commands") name = basename(name, ".md")
        const marker = this.enabled
          ? s.mdListChecked(icons.checked)
          : s.mdListUnchecked(icons.unchecked)
        const label = enabled() && this.enabled ? name : s.muted(name)
        return `${marker} ${label}${source ? s.muted(` (${source})`) : ""}`
      },
      text: path,
    }))
  }

  async loadChildren() {
    const groups = await Promise.all(
      RESOURCE_TYPES.map(async (type) => {
        const children = await this.resources(type)
        if (!children.length) return
        const enabled = () => this.enabled
        return resourceGroup({
          children,
          kind: "type",
          render(ctx) {
            const s = ctx.style
            return `${this.icon?.("primary", ctx)} ${s[enabled() && this.enabled ? "primary" : "muted"](capitalize(type))}`
          },
          text: type,
          type,
        })
      })
    )
    const children = groups.filter((group): group is ResourceItem => group !== undefined)
    this.#children.set(children)
    return children
  }

  async row(opts: { checkStatus?: boolean } = {}): Promise<ResourceItem | undefined> {
    const { pack } = this
    const children = this.#initial && !pack.isPlugin() ? await this.loadChildren() : []
    if (!children.length && !pack.isPlugin() && (this.#initial || this.#projectRoot)) return
    if (opts.checkStatus && this.#initial && pack.plugin) {
      void import("../packs.ts")
        .then(async ({ findPack }) => {
          const installed = await findPack(this.app, pack)
          if (installed && (await installed.installed()))
            this.#update.set(await installed.hasUpdate())
        })
        .catch(() => {})
    }
    const enabled = this.#enabled
    const childrenState = this.#children
    const updateState = this.#update
    const projectRoot = this.#projectRoot
    const row: ResourceItem = {
      get children() {
        return enabled.get() && !pack.isPlugin() ? childrenState.get() : []
      },
      get enabled() {
        return projectRoot ? undefined : enabled.get()
      },
      set enabled(value: boolean | undefined) {
        if (!projectRoot && value !== undefined) enabled.set(value)
      },
      iconOffset: 1,
      kind: "pack",
      pack,
      render({ style: s }) {
        const name = pack.plugin?.uri ?? prettyPath(pack.dir)
        if (projectRoot) return s.title(name)
        const marker = enabled.get()
          ? s.mdListChecked(icons.checked)
          : s.mdListUnchecked(icons.unchecked)
        const update = updateState.get()
        const status =
          update === undefined
            ? ""
            : s.delim(" · ") + (update ? s.warn("update available") : s.success("up to date"))
        return `${marker} ${s.title(name)}${enabled.get() ? status : ""}`
      },
      text: pack.plugin?.uri ?? pack.dir,
    }
    if (pack.isPlugin()) row.open = () => this.open(row)
    return row
  }

  async preview() {
    this.pack.refresh()
    await this.loadChildren()
    this.#preview = false
  }

  async open(row: ResourceItem) {
    const children = this.#children.get().length ? this.#children.get() : await this.loadChildren()
    if (this.app.isExiting()) return
    await this.app.pick<ResourceItem>({
      actions: {
        "resources.toggle": {
          desc: "Toggle item",
          fn: ({ node }) => {
            const item = node.item
            if (item?.enabled === undefined) return
            item.enabled = !item.enabled
            node.invalidate()
          },
          keys: ["tab", "enter"],
          priority: 10,
        },
      },
      details: this.enabled
        ? undefined
        : "Pack disabled. Enable it from the list to activate its resources.",
      maxHeight: this.app.$.ui.treeHeight,
      render: (item, ctx) => item.render(ctx),
      title: row.text,
      tree: { ...row, children },
      whichKey: true,
    })
  }

  async save(): Promise<boolean> {
    const selectionChanged = [...this.#before].some(
      ([path, enabled]) => this.#selection.get(path) !== enabled
    )
    if (!selectionChanged && this.#initial === this.enabled) return false
    const { pack } = this
    let filter: ResourceFilter = { ...pack.filter, enabled: this.enabled }
    if (this.#projectRoot && this.#initial === this.enabled)
      filter.enabled = this.app.ctx.config.user.$.resources?.[pack.id]?.enabled
    if (selectionChanged) {
      const selection = new Map(
        [...this.#selection].map(([path, enabled]) => [path.slice(pack.dir.length + 1), enabled])
      )
      const root = pack.scope === "user" ? "." : homePath(this.app.ctx.config.project.dir)
      filter =
        !pack.isPlugin() && pack.id === root
          ? looseSelectionFilter(
              filter,
              selection,
              this.app.ctx.config.user.$.resources?.[pack.id],
              pack.scope === "user"
            )
          : selectionFilter(filter, selection, { compact: true })
    }
    if (pack.scope === "project" && !pack.isPlugin()) delete filter.default
    await pack.updateFilter(filter)
    return true
  }
}
