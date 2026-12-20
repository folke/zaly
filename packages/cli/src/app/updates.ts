import type { State } from "@zaly/config"
import type { App } from "./app.ts"

import { compareVersions, Npm } from "@zaly/config/plugin"
import { VERSION } from "../types.ts"
import { packManager } from "./packs.ts"

const INTERVAL = 24 * 60 * 60 * 1000
const shown = new WeakMap<App, Set<string>>()

/** Show cached updates immediately and refresh due checks in the background. */
export async function checkUpdates(app: App, version = VERSION): Promise<void> {
  const logger = app.ctx.logger.child("updates")
  try {
    if (app.isExiting()) return
    const signal = AbortSignal.any([app.ctx.signal, AbortSignal.timeout(10_000)])
    const manager = await packManager(app.ctx, undefined, { signal })
    const installed = await manager.packs()
    const packs = new Map(installed.map((pack) => [pack.source.dir, pack]))
    const keys = [...packs.keys()]
    if (version !== "dev") keys.unshift("zaly")
    if (!keys.length) return
    const state = app.ctx.config.state
    let notified = shown.get(app)
    if (!notified) shown.set(app, (notified = new Set()))
    const notify = async () => {
      if (app.isExiting()) return
      const cache: Partial<NonNullable<State["updates"]>> = state.$.updates ?? {}
      const zaly = cache.zaly
      if (
        version !== "dev" &&
        zaly?.version &&
        (await compareVersions(zaly.version, version)) > 0
      ) {
        const key = `zaly:${zaly.version}`
        if (!notified.has(key)) {
          notified.add(key)
          app.notify(`Zaly **${zaly.version}** is available (running ${version}).`, {
            level: "info",
          })
        }
      }
      const updates = [...packs.values()].filter((pack) => {
        const key = pack.source.dir
        if (!cache[key]?.available) {
          notified.delete(key)
          return false
        }
        return !notified.has(key)
      })
      if (updates.length) {
        for (const pack of updates) notified.add(pack.source.dir)
        app.notify(
          `Pack updates available:\n${updates.map((pack) => `- \`${pack.source.uri}\``).join("\n")}`,
          { level: "warn" }
        )
      }
    }
    await notify()
    const claim = { done: false }
    const now = Date.now()
    await state.update((prev) => {
      const updates = prev?.updates ?? {}
      const since = Math.min(
        ...keys.map((key) => (Object.hasOwn(updates, key) ? updates[key].since : 0))
      )
      if (now - since < INTERVAL && since <= now) return
      claim.done = true
      return {
        ...prev,
        updates: {
          ...updates,
          ...Object.fromEntries(keys.map((key) => [key, { ...updates[key], since: now }])),
        },
      }
    })
    if (!claim.done) return
    const checks: Promise<void>[] = []
    const save = async (key: string, value: NonNullable<State["updates"]>[string]) => {
      await state.update((prev) => {
        // A newer refresh owns the result if this check was superseded.
        if (prev?.updates?.[key]?.since !== now) return
        return { ...prev, updates: { ...prev.updates, [key]: value } }
      })
    }
    const run = async (check: () => Promise<void>) => {
      try {
        await check()
      } catch (error) {
        logger.debug(error)
      }
    }
    if (keys.includes("zaly"))
      checks.push(
        run(async () => {
          const npm = new Npm(app.ctx.config.paths.cwd, app.ctx.config.$.system.npm, { signal })
          const latest = await npm.latest("@zaly/cli@latest")
          if (!latest) return
          await save("zaly", {
            available: (await compareVersions(latest, version)) > 0,
            since: now,
            version: latest,
          })
        })
      )
    for (const [key, pack] of packs)
      checks.push(
        run(async () => {
          await save(key, { available: await pack.hasUpdate(), since: now })
        })
      )
    await Promise.all(checks)
    await notify()
  } catch (error) {
    logger.debug(error)
  }
}
