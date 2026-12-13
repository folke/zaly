import { dirname, join } from "node:path"
import { which } from "../../../shared/src/process/system.ts"

export function bunExecutable(): string {
  if (process.versions.bun) return process.execPath
  if (process.platform !== "win32") return "bun"

  const native = which("bun.exe")
  if (native) return native
  // npm's global install puts a .cmd shim on PATH, not the native executable.
  const shim = which("bun.cmd")
  const bundled = shim && which(join(dirname(shim), "node_modules/bun/bin/bun.exe"))
  if (bundled) return bundled
  throw new Error("Cannot find bun.exe or Bun's npm launcher on PATH")
}
