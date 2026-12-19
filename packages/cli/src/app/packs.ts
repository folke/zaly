import type { ConfigScope, PluginPack, ResourcePackFilter } from "@zaly/config"
import type { Plugin, PluginManager } from "@zaly/config/plugin"
import type { PickerItem } from "@zaly/tui/widgets/picker"
import type { CliContext } from "../core/ctx.ts"
import type { App } from "./app.ts"

import { createProgressive, signal } from "@zaly/tui"

function declaredPacks(ctx: CliContext, scope?: ConfigScope) {
  const filter: ResourcePackFilter & { plugin: true } = { plugin: true, scope }
  return ctx.config.resources.list(filter)
}

async function packManager(
  ctx: CliContext,
  packs = declaredPacks(ctx).filter((p) => p.enabled)
): Promise<PluginManager> {
  const { defaultSettings } = await import("@zaly/config")
  const { PluginManager } = await import("@zaly/config/plugin")
  const system = ctx.config.user.$.system
  const refs = packs.map((p) => p.plugin)
  return new PluginManager(refs, {
    git: system?.git ?? defaultSettings.system.git,
    npm: system?.npm ?? defaultSettings.system.npm,
  })
}

function packList(packs: Plugin[]): string {
  return packs.map((p) => `- \`${p.source.uri}\``).join("\n")
}

export async function updatePacks(app: App, opts: { packs?: Plugin[] } = {}): Promise<boolean> {
  const packs = await packManager(app.ctx)
  const requested = opts.packs
  const available = requested ? await packs.packs() : await packs.updates()
  const updates = requested
    ? available.filter((p) =>
        requested.some(
          (item) => item.source.scope === p.source.scope && item.source.uri === p.source.uri
        )
      )
    : available
  if (updates.length === 0) {
    app.notify("All packs are up to date.", { level: "success" })
    return false
  }
  return app.withLoading(async () => {
    let updating = true
    app.notify(`Updating packs:\n${packList(updates)}`, {
      keep: () => updating,
    })
    const ok = await app.ctx.logger.try(async () => {
      await packs.update(updates)
      app.notify(`Updated:\n${packList(updates)}`, { level: "success" })
      return true
    }, "packs")
    if (!ok) app.notify("Failed to update packs.", { level: "error", timeout: 10_000 })
    updating = false

    // Reload, so that updates are loaded and any new resources are available
    await app.reload()

    return true
  })
}

export async function installPackFiles(app: App, requested?: PluginPack[]): Promise<boolean> {
  const packs = await packManager(app.ctx, requested)
  const missing = await packs.missing()
  if (missing.length === 0) return false
  let installing = true
  app.notify(`Installing packs:\n${packList(missing)}`, { keep: () => installing })
  try {
    await packs.install(missing)
    app.notify(`Installed:\n${packList(missing)}`, { level: "success" })
    return true
  } finally {
    installing = false
  }
}

export async function installMissingPacks(app: App): Promise<boolean> {
  const installed = await app.ctx.logger.try(() => installPackFiles(app), "packs")
  if (installed === undefined) {
    app.notify("Failed to install packs.", { level: "error", timeout: 10_000 })
    return true
  }
  if (installed) {
    app.config.resources.refresh()
    await app.ctx.plugins.load({ state: app.state })
  }
  return installed
}

export async function installPacks(
  app: App,
  opts: { scope?: ConfigScope; packs?: string[] } = {}
): Promise<boolean> {
  const uris = [...(opts.packs ?? [])]
  if (uris.length === 0) {
    const uri = await app.ctx.input("Enter the pack URI to install:")
    if (!uri) return false
    uris.push(uri)
  }

  return app.withLoading(async () => {
    const scope = opts.scope ?? "user"

    const config = app.ctx.config
    await config.update(
      (prev) => ({ ...prev, packs: [...new Set([...(prev?.packs ?? []), ...uris])] }),
      scope
    )
    // An explicit /install selects the pack, but not any of its project resources.
    for (const pack of declaredPacks(app.ctx, scope).filter(
      (p) => uris.includes(p.plugin.uri) && !p.enabled
    )) {
      const { default: _default, ...filter } = pack.filter
      // oxlint-disable-next-line no-await-in-loop
      await pack.updateFilter({ ...filter, enabled: true })
    }

    // Reload will install missing packs and load them
    await app.reload()
    return true
  })
}

export async function removePack(app: App, pack: Plugin): Promise<boolean> {
  const scope = pack.source.scope
  const uri = pack.source.uri

  await app.ctx.config[scope]?.update((config) => ({
    ...config,
    packs: (config?.packs ?? []).filter((p) => p !== uri),
  }))

  await app.reload()
  return true
}

export async function packUpdates(app: App, opts: { notify?: boolean } = {}): Promise<void> {
  const packs = await packManager(app.ctx)
  const updates = await packs.updates()
  if (updates.length === 0) {
    if (opts.notify) app.notify("All packs are up to date.", { level: "success" })
    return
  }
  app.notify(`Pack updates available:\n${packList(updates)}`, { level: "warn" })
}

type PackItem = PickerItem & { pack: Plugin; update?: boolean; active: boolean }

export async function managePacks(app: App, opts: { scope?: ConfigScope } = {}): Promise<void> {
  const [gen, setGen] = signal(0)

  const items = createProgressive<PackItem[]>(
    async (ctx) => {
      gen() // track generation
      const packs = declaredPacks(app.ctx, opts.scope)
      const manager = await packManager(app.ctx, packs)
      const all = await manager.packs()
      const active = new Set(packs.filter((p) => p.enabled).map((p) => p.plugin))
      const ret: PackItem[] = all.map((p) => ({
        active: active.has(p.source),
        pack: p,
        text: p.source.uri,
      }))
      ctx.set(ret)
      await Promise.all(
        ret
          .filter((item) => item.active)
          .map(async (item) => {
            item.update = await item.pack.hasUpdate()
          })
      )
      return ret
    },
    { initialValue: [], throttle: 0 }
  )

  const update = () => setGen((g) => g + 1)

  await app.pick<PackItem>({
    actions: {
      "pack.install": {
        desc: "Install a pack.",
        fn: async () => {
          await installPacks(app, opts)
          update()
        },
        keys: ["alt-i"],
      },
      "pack.remove": {
        desc: "Remove the selected pack.",
        fn: async ({ node }) => {
          const item = node.item
          if (!item) return
          const ok = await removePack(app, item.pack)
          if (ok) {
            node.invalidate()
            update()
          }
        },
        keys: ["alt-r"],
      },
      "pack.update": {
        desc: "Update the selected pack.",
        fn: async ({ node }) => {
          const item = node.item
          if (!item?.active) return
          const ok = await updatePacks(app, { packs: [item.pack] })
          if (ok) {
            item.update = false
            node.invalidate()
            update()
          }
        },
        keys: ["alt-u"],
      },
    },
    items,
    render: (item, ctx) => {
      const delim = ctx.style.delim(" • ")
      const s = ctx.style
      const p = item.pack
      const scope = s.primary(p.source.scope)
      let status = s.muted(item.active ? "checking..." : "disabled")
      if (item.update !== undefined)
        status = item.update ? s.warn("update available") : s.success("up to date")
      return `${s.bold(p.source.uri)}${delim}${scope}${delim}${status}`
    },
    title: "Manage Packs",
    whichKey: true,
  })
}
