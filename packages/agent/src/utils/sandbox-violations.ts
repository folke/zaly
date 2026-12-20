import type { SandboxViolationEvent } from "@anthropic-ai/sandbox-runtime"

import { cleanTextTui } from "@zaly/shared/text"
import { basename, dirname } from "pathe"

const filesystemOperations = new Set(
  "open openat openat2 unlink unlinkat rename renameat renameat2 mkdir mkdirat rmdir link linkat symlink symlinkat truncate chmod fchmodat chown fchownat readlink readlinkat stat lstat statx access faccessat utime utimes utimensat".split(
    " "
  )
)

/** Group three or more distinct filenames by operation and directory. */
export function groupSandboxViolations(
  events: readonly SandboxViolationEvent[]
): SandboxViolationEvent[] {
  const unique = [...new Map(events.map((event) => [cleanTextTui(event.line), event])).entries()]
  const groups = new Map<string, { directory: string; files: Set<string>; operation: string }>()
  const parsed = unique.map(([line]) => {
    const linux = /^(deny [a-z0-9_]+) (\/[^\r\n]+)$/.exec(line)
    const mac =
      /^(?:Sandbox:[ \t]*)?[^\r\n()]+\(\d+\)[ \t]+deny\(\d+\)[ \t]+(file-[a-z-]+)[ \t]+(\/[^\r\n]+)$/.exec(
        line
      )
    const operation = linux?.[1] ?? (mac ? `deny ${mac[1]}` : undefined)
    const path = linux?.[2] ?? mac?.[2]
    if (!operation || !path || path.endsWith("/")) return
    if (linux && !filesystemOperations.has(operation.slice("deny ".length))) return
    const directory = dirname(path)
    const key = `${operation}\n${directory}`
    let group = groups.get(key)
    if (!group) {
      group = { directory, files: new Set(), operation }
      groups.set(key, group)
    }
    group.files.add(basename(path))
    return key
  })
  const shown = new Set<string>()
  return unique.flatMap(([line, event], index) => {
    const key = parsed[index]
    const group = key ? groups.get(key) : undefined
    if (!key || !group || group.files.size < 3) return [{ ...event, line }]
    if (shown.has(key)) return []
    shown.add(key)
    const directory = group.directory === "/" ? "/" : `${group.directory}/`
    return [{ ...event, line: `${group.operation} ${directory} — ${group.files.size} files` }]
  })
}
