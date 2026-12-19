import type { McpManager } from "@zaly/ai/mcp"
import type { ConfigScope, PluginPack, ResourcePack, ResourceType } from "@zaly/config"
import type { RenderCtx } from "@zaly/tui"
import type { Select } from "@zaly/tui/widgets/select"
import type { McpDefinition } from "../core/mcp.ts"
import type { App } from "./app.ts"
import type { ResourceItem, ResourceView } from "./resources/items.ts"

import { RESOURCE_TYPES } from "@zaly/config"
import { homePath } from "@zaly/shared"
import { cleanText } from "@zaly/shared/text"
import { signal } from "@zaly/tui"
import { mcpCatalog, mcpResourcePath } from "../core/mcp.ts"
import { editMcpServer, mcpStatus, saveMcpSelection } from "./mcp.ts"
import { icons, resourceGroup } from "./resources/items.ts"
import { PackEntry } from "./resources/pack.ts"

class Resources {
  #packs = new Map<ResourcePack, PackEntry>()
  #mcp = new Map<McpDefinition, ResourceItem>()
  #projectTrust?: boolean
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

  mcp(definition: McpDefinition, manager?: McpManager): ResourceItem {
    const { id, overriddenBy, plugin } = definition
    const [enabled, setEnabled] = signal(definition.enabled)
    const item: ResourceItem = {
      definition,
      get enabled() {
        return overriddenBy === undefined ? enabled() : undefined
      },
      set enabled(value) {
        if (overriddenBy === undefined && value !== undefined) setEnabled(value)
      },
      kind: "mcp",
      render(ctx) {
        const s = ctx.style
        const client = enabled() && !overriddenBy ? manager?.clients({ id })[0] : undefined
        const name = client?.serverName
        const marker = enabled()
          ? s.mdListChecked(icons.checked)
          : s.mdListUnchecked(icons.unchecked)
        const parts = [
          overriddenBy ? s.title(cleanText(id)) : `${marker} ${s.title(cleanText(id))}`,
        ]
        if (name && name !== id) parts.push(s.muted(cleanText(name)))
        if (plugin) parts.push(s.muted(`via ${cleanText(definition.source ?? plugin)} plugin`))
        if (overriddenBy) parts.push(s.warn(`Overridden by ${cleanText(overriddenBy)}`))
        else if (enabled()) parts.push(mcpStatus(ctx, client?.status ?? "disconnected"))
        return parts.join(s.delim(" · "))
      },
      text: cleanText(id),
    }
    if (overriddenBy === undefined)
      item.open = async () => {
        await this.saveMcp(definition)
        if (!this.app.isExiting()) await editMcpServer(this.app, definition)
      }
    this.#mcp.set(definition, item)
    return item
  }

  async saveMcp(only?: McpDefinition) {
    const changes = new Map<ConfigScope, Map<string, boolean>>()
    const updated: [McpDefinition, boolean][] = []
    for (const [definition, item] of this.#mcp) {
      if (only && definition !== only) continue
      const { enabled } = item
      if (enabled === undefined || enabled === definition.enabled) continue
      const { scope } = definition
      const paths = changes.get(scope) ?? new Map<string, boolean>()
      paths.set(mcpResourcePath(definition.id), enabled)
      changes.set(scope, paths)
      updated.push([definition, enabled])
    }
    await saveMcpSelection(this.app, changes)
    for (const [definition, enabled] of updated) definition.enabled = enabled
  }

  async pack(pack: ResourcePack, opts: { projectRoot?: boolean; checkStatus?: boolean } = {}) {
    const entry = new PackEntry(this.app, pack, opts)
    const row = await entry.row(opts)
    if (row) this.#packs.set(pack, entry)
    return row
  }

  async tree(filter: ResourceView): Promise<ResourceItem> {
    const config = this.app.ctx.config
    const packs =
      filter.type === "mcp"
        ? []
        : config.resources.list(filter.type === "pack" ? { ...filter, plugin: true } : filter)
    const definitions =
      this.app.ctx.$agent && !filter.plugin && filter.type !== "pack"
        ? mcpCatalog(this.app.ctx).definitions
        : []
    const manager = definitions.some((def) => def.enabled && !def.overriddenBy)
      ? await this.app.ctx.mcp()
      : undefined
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
    const items = await Promise.all(
      packs.map((pack) => this.pack(pack, { checkStatus: true, projectRoot: pack === project }))
    )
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
      const servers = definitions
        .filter((def) => def.scope === scope)
        .map((def) => this.mcp(def, manager))
      if (filter.type === "mcp") return servers
      if (filter.type === "pack") return declared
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
      if (servers.length)
        groups.push(
          resourceGroup({
            children: servers,
            kind: "mcp-servers",
            render(ctx) {
              const s = ctx.style
              return `${this.icon?.("primary", ctx)} ${s[this.enabled ? "primary" : "muted"]("MCP Servers")}`
            },
            text: "MCP Servers",
          })
        )
      return [...groups, ...disabled]
    }
    if (filter.type) {
      for (const scope of ["project", "user"] as const) {
        if (filter.scope && filter.scope !== scope) continue
        const text = scope === "project" ? "Project" : "User"
        if (scope === "project" && !config.trusted) {
          children.push({
            kind: "project",
            render: ({ style }) =>
              `${style.muted(icons.disabled)} ${style.accent.bold(text)} ${style.muted("· Not trusted")}`,
            scope,
            text,
          })
          continue
        }
        const entries = sources(scope)
        if (!entries.length) {
          const message = filter.type === "pack" ? "No packs" : "No MCP servers"
          children.push({
            kind: filter.type === "pack" ? "packs" : "mcp-servers",
            render: ({ style }) => style.muted(`${icons.disabled} ${text} · ${message}`),
            scope,
            text,
          })
          continue
        }
        children.push(
          resourceGroup({
            children: entries,
            iconOffset: 1,
            kind: filter.type === "pack" ? "packs" : "mcp-servers",
            render(ctx) {
              return `${this.icon?.("primary", ctx)} ${ctx.style.accent.bold(text)}`
            },
            scope,
            text,
          })
        )
      }
      return root
    }
    if (filter.scope !== "user") {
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
    if (filter.scope !== "project") {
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
    const previews = items.filter(
      (row) => row.kind === "pack" && this.#packs.get(row.pack)?.needsPreview
    )
    if (!previews.length) return Promise.resolve()
    this.#pending = this.#pending.then(() => this.#preview(previews))
    return this.#pending
  }

  async #preview(items: ResourceItem[]) {
    const pending = items.flatMap((item) => {
      if (item.kind !== "pack") return []
      const entry = this.#packs.get(item.pack)
      return entry?.needsPreview ? [entry] : []
    })
    if (!pending.length) return
    const { ctx } = this.app
    const ok = await ctx.logger.try(async () => {
      const declared = pending
        .map((entry) => entry.pack)
        .filter((pack): pack is PluginPack => pack.isPlugin())
      if (declared.length) {
        const { installPackFiles } = await import("./packs.ts")
        await installPackFiles(this.app, declared)
      }
      await Promise.all(pending.map((entry) => entry.preview()))
      return true
    }, "packs")
    if (!ok) {
      for (const entry of pending) if (entry.needsPreview) entry.enabled = false
      this.app.notify("Failed to prepare pack resources.", { level: "warn" })
    }
  }

  async open(item: ResourceItem) {
    await this.#pending
    if (!this.app.isExiting()) await item.open?.()
  }

  async save() {
    await this.#pending
    let reload = false
    for (const entry of this.#packs.values()) {
      // oxlint-disable-next-line no-await-in-loop
      if (await entry.save()) reload = true
    }
    if (this.#projectTrust !== undefined) {
      await saveProjectTrust(this.app, this.#projectTrust)
      reload = true
    }
    if (reload) await this.app.reload()
    await this.saveMcp()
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
    packs.map((pack) =>
      resources.pack(pack, { projectRoot: pack.dir === config.project.dir && !pack.isPlugin() })
    )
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

export async function pickResources(app: App, opts: ResourceView = {}) {
  let focus: ResourceItem | undefined
  /* oxlint-disable no-await-in-loop -- Pack management refreshes the tree after a mutation. */
  do {
    const resources = new Resources(app)
    const root = await resources.tree(opts)
    const toggle = ({ node }: { node: Select<ResourceItem> }) => {
      const item = node.item
      if (item?.kind === "user") {
        app.notify("Toggle user resources individually.", { level: "info" })
        return
      }
      if (item?.enabled === undefined) return
      const pending = resources.toggle(item)
      node.invalidate()
      return pending
    }
    const packs = opts.type === "pack" ? await import("./packs.ts") : undefined
    const packActions = packs?.packActions(app)
    let title = `Manage ${opts.scope ?? "all"} resources`
    if (opts.type === "mcp") title = "MCP Servers"
    if (opts.type === "pack") title = "Manage Packs"
    let management: (() => Promise<boolean>) | undefined
    const manage = (node: Select<ResourceItem>, operation: "install" | "remove" | "update") => {
      const item = node.item
      if (!item || !packActions) return
      const pack = item.kind === "pack" ? item.pack : undefined
      const scope =
        item.scope ??
        pack?.scope ??
        (item.kind === "user" || item.kind === "project" ? item.kind : opts.scope)
      if (!scope || (operation !== "install" && !pack)) return
      management = () => packActions[operation](scope, pack)
      node.action("select.accept")
    }
    const selected = await app.pick<ResourceItem>({
      actions: {
        "resources.open": {
          desc: "Open details or toggle item",
          fn: async ({ node }) => {
            const item = node.item
            try {
              await (item?.open ? resources.open(item) : toggle({ node }))
            } catch (error) {
              if (!app.isExiting()) app.notify(String(error), { level: "error" })
            }
            node.invalidate()
          },
          keys: ["enter"],
          priority: 10,
        },
        "resources.toggle": { desc: "Toggle item", fn: toggle, keys: ["tab"], priority: 10 },
        ...(packActions && {
          "pack.install": {
            desc: "Install a pack in this scope",
            fn: ({ node }) => manage(node, "install"),
            keys: ["alt-i"],
          },
          "pack.remove": {
            desc: "Remove the selected pack",
            fn: ({ node }) => manage(node, "remove"),
            keys: ["alt-r"],
          },
          "pack.update": {
            desc: "Update the selected pack",
            fn: ({ node }) => manage(node, "update"),
            keys: ["alt-u"],
          },
        }),
      },
      active:
        focus &&
        ((item) =>
          item.kind === focus?.kind &&
          item.text === focus.text &&
          (item.kind !== "pack" || focus.kind !== "pack" || item.pack.scope === focus.pack.scope)),
      maxHeight: app.$.ui.treeHeight,
      render: (item, ctx) => item.render(ctx),
      title,
      tree: root,
      whichKey: true,
    })
    await resources.save()
    if (!management || app.isExiting()) return
    await management()
    focus = selected
  } while (!app.isExiting())
  /* oxlint-enable no-await-in-loop */
}
