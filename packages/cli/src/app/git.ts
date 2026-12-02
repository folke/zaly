import { execFile } from "node:child_process"
import { watch } from "node:fs"
import { readFile } from "node:fs/promises"
import { promisify } from "node:util"
import { join } from "pathe"

const exec = promisify(execFile)

export async function watchGitBranch(
  cwd: string,
  update: (branch: string | undefined) => void,
  signal: AbortSignal
): Promise<void> {
  let gitDir: string
  try {
    const { stdout } = await exec("git", ["rev-parse", "--absolute-git-dir"], {
      cwd,
      signal,
      timeout: 2000,
    })
    gitDir = stdout.trim()
  } catch {
    return // Not a repository, or Git isn't installed.
  }
  if (signal.aborted) return

  let revision = 0
  let current: string | undefined
  let timer: ReturnType<typeof setTimeout> | undefined
  const refresh = async () => {
    const next = ++revision
    const head = await readFile(join(gitDir, "HEAD"), "utf8").catch(() => "")
    if (signal.aborted || next !== revision) return
    const value = head.trim()
    let branch: string | undefined
    if (value.startsWith("ref: refs/heads/")) branch = value.slice("ref: refs/heads/".length)
    else if (/^(?:[\da-f]{40}|[\da-f]{64})$/i.test(value)) branch = value.slice(0, 8)
    if (branch !== current) {
      current = branch
      update(branch)
    }
  }

  try {
    // Git replaces HEAD atomically; watching the file itself would lose updates.
    const watcher = watch(gitDir, { persistent: false }, (_event, file) => {
      if (file !== null && file !== "HEAD") return
      clearTimeout(timer)
      timer = setTimeout(() => void refresh(), 30)
      timer.unref()
    })
    const close = () => {
      clearTimeout(timer)
      watcher.close()
    }
    signal.addEventListener("abort", close, { once: true })
    watcher.on("error", () => {
      close()
      signal.removeEventListener("abort", close)
    })
  } catch {
    // Still show the initial branch if filesystem watching isn't available.
  }
  await refresh()
}
