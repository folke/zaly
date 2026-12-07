import { execFile } from "node:child_process"
import { copyFileSync, mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { fileURLToPath } from "node:url"
import { promisify } from "node:util"
import { readManifest } from "../../src/manifest.ts"

const exec = promisify(execFile)

export async function installedRelease(
  dir: string,
  linker: "hoisted" | "isolated" = "hoisted"
): Promise<{ cwd: string; dispose: () => void }> {
  const manifest = readManifest(dir)
  const cwd = mkdtempSync(join(tmpdir(), "zaly-installed-test-"))
  const dispose = () => rmSync(cwd, { recursive: true, force: true })
  try {
    writeFileSync(
      join(cwd, "package.json"),
      JSON.stringify({
        name: "zaly-packed-test",
        private: true,
        type: "module",
        // Isolated linkers must use the packed artifacts for transitive Zaly dependencies too.
        overrides:
          linker === "isolated"
            ? Object.fromEntries(
                manifest.packages.map((pkg) => [pkg.name, `file:${join(dir, pkg.tarball)}`])
              )
            : undefined,
      })
    )
    const tarballs = manifest.packages.map((pkg) => join(dir, pkg.tarball))
    await (linker === "isolated"
      ? exec("bun", ["add", "--linker=isolated", ...tarballs], { cwd })
      : exec("npm", ["install", "--no-audit", "--no-fund", ...tarballs], { cwd }))
    copyFileSync(
      fileURLToPath(new URL("../fixtures/packed-smoke.mjs", import.meta.url)),
      join(cwd, "smoke.mjs")
    )
    copyFileSync(
      fileURLToPath(new URL("../fixtures/packed-loader.mjs", import.meta.url)),
      join(cwd, "loader.mjs")
    )
    return { cwd, dispose }
  } catch (error) {
    dispose()
    throw error
  }
}
