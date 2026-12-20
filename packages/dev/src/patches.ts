import { readFileSync, statSync } from "node:fs"
import { join } from "pathe"
import { ts } from "ts-morph"
import { workspace } from "./utils.ts"

type PatchManifest = {
  patchedDependencies?: Record<string, string>
}

type Lockfile = {
  packages?: Record<string, [string, ...unknown[]]>
}

/** Catch unused patch targets; Bun only applies patches to resolved versions. */
export function checkPatches(root = workspace): void {
  const manifest = JSON.parse(readFileSync(join(root, "package.json"), "utf8")) as PatchManifest
  const patches = Object.entries(manifest.patchedDependencies ?? {})
  if (!patches.length) return

  const lockPath = join(root, "bun.lock")
  const parsed = ts.parseConfigFileTextToJson(lockPath, readFileSync(lockPath, "utf8"))
  if (parsed.error) throw new Error(ts.flattenDiagnosticMessageText(parsed.error.messageText, "\n"))
  const lock = parsed.config as Lockfile
  const resolved = new Set(Object.values(lock.packages ?? {}).map(([target]) => target))
  const errors: string[] = []

  for (const [target, patch] of patches) {
    if (!statSync(join(root, patch), { throwIfNoEntry: false })?.isFile())
      errors.push(`Missing patch file: ${patch} (${target})`)
    if (resolved.has(target)) continue

    const name = target.slice(0, target.lastIndexOf("@"))
    const versions = [...resolved]
      .filter((entry) => entry.startsWith(`${name}@`))
      .map((entry) => entry.slice(name.length + 1))
      .toSorted()
    errors.push(
      `Unused patch: ${target}\n` +
        `Resolved versions: ${versions.length ? versions.join(", ") : "none"}\n` +
        `Update or remove ${patch} and its patchedDependencies entry.`
    )
  }

  if (errors.length) throw new Error(`Dependency patch validation failed:\n${errors.join("\n\n")}`)
}
