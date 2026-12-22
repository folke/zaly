import { readdirSync, readFileSync } from "node:fs"
import { join } from "node:path"
import { fileURLToPath } from "node:url"
import { defineConfig } from "vitest/config"

const pkgDir = join(fileURLToPath(import.meta.url), "../packages")
const packages = readdirSync(pkgDir, { withFileTypes: true })
  .filter((d) => d.isDirectory())
  .map((d) => d.name)

// Use workspace sources in Vitest without advertising the `bun` runtime to Node.
// Vitest forwards SSR conditions as CLI flags, which native workers inherit.
const sourceAliases = packages.flatMap((pkg) => {
  const dir = join(pkgDir, pkg)
  const manifest = JSON.parse(readFileSync(join(dir, "package.json"), "utf8")) as {
    name: string
    exports?: Record<string, string | { bun?: string }>
  }
  return Object.entries(manifest.exports ?? {}).flatMap(([key, target]) => {
    if (typeof target === "string" || !target.bun) return []
    const id = key === "." ? manifest.name : `${manifest.name}${key.slice(1)}`
    // A string alias would also match subpaths of this export.
    const escaped = id.replace(/[.*+?^${}()|[\]\\]/g, String.raw`\$&`)
    return [{ find: new RegExp(`^${escaped}$`), replacement: join(dir, target.bun) }]
  })
})

export default defineConfig({
  test: {
    alias: [
      ...sourceAliases,
      { find: "#md", replacement: join(pkgDir, "tui/src/runtime/md.node.ts") },
      { find: "#ansi", replacement: join(pkgDir, "shared/src/runtime/ansi.node.ts") },
      { find: "#glob", replacement: join(pkgDir, "shared/src/runtime/glob.node.ts") },
    ],
    environment: "node",
    setupFiles: [fileURLToPath(new URL("packages/dev/test/setup.ts", import.meta.url))],
    update: "new",
    coverage: {
      include: [`${pkgDir}/*/src/**/*.ts`],
    },
    projects: packages.map((name) => ({
      extends: true,
      test: {
        name: `@zaly/${name}`,
        root: `${pkgDir}/${name}`,
      },
    })),
  },
})
