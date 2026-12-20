import type { ConfigScope, PluginPack, ResourcePack, ResourcePackFilter } from "@zaly/config"
import type { Plugin, PluginManager } from "@zaly/config/plugin"
import type { CliContext } from "../core/ctx.ts"
import type { App } from "./app.ts"

function declaredPacks(ctx: CliContext, scope?: ConfigScope) {
  const filter: ResourcePackFilter & { plugin: true } = { plugin: true, scope }
  return ctx.config.resources.list(filter)
}

export async function packManager(
  ctx: CliContext,
  packs = declaredPacks(ctx).filter((p) => p.enabled),
  opts: { signal?: AbortSignal } = {}
): Promise<PluginManager> {
  const { defaultSettings } = await import("@zaly/config")
  const { PluginManager } = await import("@zaly/config/plugin")
  const system = ctx.config.user.$.system
  const refs = packs.map((p) => p.plugin)
  return new PluginManager(refs, {
    git: system?.git ?? defaultSettings.system.git,
    npm: system?.npm ?? defaultSettings.system.npm,
    signal: opts.signal,
  })
}

function packList(packs: Plugin[]): string {
  return packs.map((p) => `- \`${p.source.uri}\``).join("\n")
}

async function clearUpdateCache(app: App, packs: Plugin[]) {
  await app.ctx.config.state.update((prev) => {
    const updates = { ...prev?.updates }
    let changed = false
    for (const pack of packs) {
      if (!Object.hasOwn(updates, pack.source.dir)) continue
      updates[pack.source.dir] = { available: false, since: Date.now() }
      changed = true
    }
    return changed ? { ...prev, updates } : undefined
  })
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
      await clearUpdateCache(app, updates)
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
    await clearUpdateCache(app, missing)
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
      // oxlint-disable-next-line no-await-in-loop
      await pack.updateFilter({ ...pack.filter, enabled: true })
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

export async function findPack(app: App, pack: ResourcePack) {
  if (!pack.isPlugin()) return
  const manager = await packManager(app.ctx, [pack as PluginPack])
  const [entry] = await manager.packs()
  return entry
}

export function packActions(app: App) {
  return {
    async install(scope: ConfigScope) {
      if (scope === "project" && !app.ctx.config.trusted) {
        app.notify("Trust the project before installing a project pack.", { level: "warn" })
        return false
      }
      return installPacks(app, { scope })
    },
    async remove(_scope: ConfigScope, resource?: ResourcePack) {
      const pack = resource && (await findPack(app, resource))
      return pack ? removePack(app, pack) : false
    },
    async update(_scope: ConfigScope, resource?: ResourcePack) {
      if (!resource?.enabled) return false
      const pack = await findPack(app, resource)
      return pack ? updatePacks(app, { packs: [pack] }) : false
    },
  }
}

export async function managePacks(app: App, opts: { scope?: ConfigScope } = {}): Promise<void> {
  const { pickResources } = await import("./resources.ts")
  await pickResources(app, { ...opts, type: "pack" })
}
