import type { PackageJson } from "pkg-types"

import { join } from "pathe"
import { allPkgs, workspace } from "./utils.ts"

export const runtimeTypeExclusions = ["!@types/bun", "!@types/node"]

async function save(target: Bun.BunFile, original: string, manifest: PackageJson) {
  const after = `${JSON.stringify(manifest, undefined, 2)}\n`
  if (original !== after) await Bun.write(target, after)
}

export async function syncRuntime(): Promise<void> {
  const config = Bun.TOML.parse(await Bun.file(join(workspace, "mise.toml")).text()) as {
    tools?: Record<string, unknown>
  }
  const pin = (name: "bun" | "node") => {
    const version = config.tools?.[name]
    if (typeof version !== "string" || !/^\d+\.\d+\.\d+$/.test(version))
      throw new Error(`Expected an exact tools.${name} version in mise.toml`)
    return version
  }
  const bun = pin("bun")
  const node = pin("node")
  const file = Bun.file(join(workspace, "package.json"))
  const before = await file.text()
  const json = JSON.parse(before) as PackageJson
  json.packageManager = `bun@${bun}`
  json.engines = { ...json.engines, bun: `>=${bun}`, node: `>=${node}` }
  json.devDependencies = { ...json.devDependencies, "@types/bun": bun, "@types/node": node }
  delete json.devEngines
  const engines = json.engines
  await save(file, before, json)

  const packages = await allPkgs()
  await Promise.all(
    packages.map(async (pkg) => {
      if (!pkg.json.engines) return
      const target = Bun.file(join(pkg.dir, "package.json"))
      const original = await target.text()
      const manifest = JSON.parse(original) as PackageJson
      manifest.engines = { ...manifest.engines, bun: engines.bun, node: engines.node }
      await save(target, original, manifest)
    })
  )
}
