import type { Timing } from "../debug.ts"

import { createRequire } from "node:module"

const require = createRequire(import.meta.url)

/** Temporary module-cache display: filesystem grouping, not dependency or execution order. */
export function formatModules(
  paths: Iterable<string> = new Set(Object.keys(require.cache)),
  cwd = process.cwd()
): string {
  type Branch = { children: Map<string, Branch>; files: number }
  const root: Branch = { children: new Map(), files: 0 }
  const prefix = `${cwd.replaceAll("\\", "/").replace(/\/$/, "")}/`
  for (let path of new Set(paths)) {
    path = path.replaceAll("\\", "/")
    if (path.startsWith(prefix)) path = path.slice(prefix.length)
    // Keep package versions, but omit Bun's repeated node_modules/package store scaffolding.
    path = path.replace(
      /(^|\/)node_modules\/\.bun\/([^/]+)\/node_modules\/(?:@[^/]+\/)?[^/]+\//,
      "$1node_modules/$2/"
    )
    let branch = root
    branch.files++
    for (const part of path.split("/").filter(Boolean)) {
      let child = branch.children.get(part)
      if (!child) {
        child = { children: new Map(), files: 0 }
        branch.children.set(part, child)
      }
      child.files++
      branch = child
    }
  }
  const lines = [`Loaded modules: ${root.files} files (directory tree, not import order)`]
  function visit(parent: Branch, indent: string) {
    const entries = [...parent.children].toSorted(([a], [b]) => a.localeCompare(b))
    for (const [index, entry] of entries.entries()) {
      let [name, branch] = entry
      while (branch.children.size === 1) {
        const [part, child] = branch.children.entries().next().value!
        name += `/${part}`
        branch = child
      }
      const last = index === entries.length - 1
      lines.push(
        `${indent}${last ? "└─" : "├─"} ${name}${branch.children.size ? ` (${branch.files})` : ""}`
      )
      visit(branch, indent + (last ? "   " : "│  "))
    }
  }
  visit(root, "")
  return lines.join("\n")
}

export function formatTimings(roots: Timing[]): string {
  const lines: string[] = []
  const now = performance.now()

  function visit(timings: Timing[], prefix: string) {
    for (const [index, timing] of timings.entries()) {
      const last = index === timings.length - 1
      const duration = timing.duration ?? now - timing.start
      const running = timing.duration === undefined ? " (running)" : ""

      lines.push(
        `${prefix}${last ? "└─" : "├─"} ${timing.name}: ` +
          `${duration.toFixed(1)} ms ` +
          `(+${timing.start.toFixed(1)} ms)${running}`
      )
      visit(timing.children, prefix + (last ? "   " : "│  "))
    }
  }

  visit(roots, "")
  return lines.join("\n")
}
