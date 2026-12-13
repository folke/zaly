import { delimiter } from "node:path"
import { platform } from "node:process"
import { join } from "pathe"
import { safeStat } from "../utils.ts"

// ── Environment helpers ────────────────────────────────────────────────
const cache = new Map<string, string | undefined>()

export function which(cmd: string, opts: { update?: boolean } = {}): string | undefined {
  if (opts.update) cache.delete(cmd)
  if (!cache.has(cmd)) cache.set(cmd, _which(cmd))
  return cache.get(cmd)
}

/** PATH probe — returns the resolved absolute path of an executable,
 *  or `undefined` when not found. Truthy check works for the
 *  "is X installed?" use case (`if (which("rg")) …`); the path itself
 *  is useful for spawning the exact binary or showing the user where
 *  a tool was resolved.
 *
 *  Synchronous and avoids spawning a subprocess (no `command -v` /
 *  `where` shell-out). Iterates `PATH`, stats each candidate, and
 *  checks the executable bit on POSIX or `PATHEXT` on Windows.
 *
 *  - `cmd` containing a path separator → not searched in PATH; the
 *    given path is checked directly.
 *  - On Windows, falls through `PATHEXT` (defaults to `.COM;.EXE;.BAT;.CMD`)
 *    when `cmd` lacks an extension.
 *  - When running under Bun, defers to `Bun.which()` (native, faster). */
function _which(cmd: string): string | undefined {
  // Bun fast path — native PATH lookup without our manual stat loop.
  // `Bun.which` returns `null` when not found, `string` otherwise.
  const bun = (globalThis as { Bun?: { which?: (cmd: string) => string | null } }).Bun
  if (bun?.which) return bun.which(cmd) ?? undefined

  // Explicit path? Just check it directly — don't search PATH.
  if (cmd.includes("/") || (platform === "win32" && cmd.includes("\\"))) {
    return isExecutable(cmd) ? cmd : undefined
  }

  const pathEnv = process.env.PATH ?? ""
  if (pathEnv === "") return undefined
  const exts = pathExtensions()
  if (platform === "win32" && exts.some((ext) => cmd.toLowerCase().endsWith(ext.toLowerCase()))) {
    exts.unshift("")
  }

  for (const dir of pathEnv.split(delimiter)) {
    if (dir === "") continue
    for (const ext of exts) {
      const candidate = join(dir, cmd + ext)
      if (isExecutable(candidate)) return candidate
    }
  }
  return undefined
}

/** Per-platform extension list to try after the bare command name.
 *  POSIX: empty string (just the literal name). Windows: each entry of
 *  `PATHEXT`. */
function pathExtensions(): string[] {
  if (platform !== "win32") return [""]
  const raw = process.env.PATHEXT ?? ".COM;.EXE;.BAT;.CMD"
  return raw.split(";").filter((e) => e !== "")
}

function isExecutable(path: string): boolean {
  const s = safeStat(path)
  if (!s || !s.isFile()) return false
  // On Windows, file existence + correct extension is sufficient — the
  // OS uses extension to determine executability. On POSIX, check the
  // execute bit (any of user/group/other).
  if (platform === "win32") return true
  return (Number(s.mode) & 0o111) !== 0
}

export function bash(): [string, ...string[]] {
  if (platform === "win32") {
    const dirs = [
      process.env.ProgramFiles,
      process.env.ProgramW6432,
      process.env["ProgramFiles(x86)"],
    ].filter((v): v is string => !!v)
    const candidates = [
      ...dirs.flatMap((dir) => [
        join(dir, "Git", "bin", "bash.exe"),
        join(dir, "Git", "usr", "bin", "bash.exe"),
      ]),
      String.raw`C:\msys64\usr\bin\bash.exe`,
    ]
    const bashPath = which("bash.exe")
    if (bashPath) return [bashPath]
    for (const candidate of candidates) if (isExecutable(candidate)) return [candidate]
  }
  return ["bash"]
}

/** Launch an HTTP(S) URL in the default browser. Returns false if the launcher cannot start. */
export async function openBrowser(url: string): Promise<boolean> {
  try {
    const { protocol } = new URL(url)
    if (protocol !== "http:" && protocol !== "https:") return false
    const { spawn } = await import("node:child_process")
    // Avoid cmd.exe: it interprets ampersands in OAuth query strings as separators.
    let cmd = "xdg-open"
    const args = [url]
    if (platform === "darwin") cmd = "open"
    else if (platform === "win32") {
      cmd = "rundll32.exe"
      args.unshift("url.dll,FileProtocolHandler")
    }
    const child = spawn(cmd, args, { detached: true, stdio: "ignore", windowsHide: true })
    return await new Promise<boolean>((resolve) => {
      child.once("error", () => resolve(false))
      child.once("spawn", () => {
        child.unref()
        resolve(true)
      })
    })
  } catch {
    return false
  }
}
