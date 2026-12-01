// oxlint-disable no-await-in-loop
import type { ToolContext } from "@zaly/ai"

import { AiError } from "@zaly/ai"
import { normPath } from "@zaly/shared"
import { which } from "@zaly/shared/process"
import { lstat, realpath } from "node:fs/promises"
import { dirname, relative } from "pathe"
import { containsPath } from "../permissions/policy.ts"

export async function searchPaths(ctx: ToolContext, paths?: string[]) {
  const rg = which("rg")
  if (!rg) {
    throw new AiError({
      code: "MISSING_TOOL",
      message: `${ctx.name ?? "search"} requires ripgrep (rg). Install it and make sure it is on PATH.`,
    })
  }

  const permissions = ctx.permissions
  if (!permissions)
    return {
      cmd: rg,
      cwd: normPath(ctx.cwd),
      exclude: [],
      paths: paths?.length ? paths : ["."],
    }
  const cwd = normPath(await realpath(normPath(ctx.cwd)))

  const roots = [...new Set((paths?.length ? paths : [cwd]).map((path) => normPath(cwd, path)))]
  const denyRead = new Set<string>()
  const approved: string[] = []
  for (const root of roots) {
    ctx.signal?.throwIfAborted()
    const resolved = await realpath(root).catch((error: NodeJS.ErrnoException) => {
      if (error.code !== "ENOENT") throw error
      return root
    })
    const path = normPath(resolved)
    // A symlink target can contain a literal backslash on POSIX. Normalizing
    // it to a slash would point ripgrep at a different path.
    if (path !== resolved && process.platform !== "win32") throw denied(root)
    const stat = await lstat(path).catch((error: NodeJS.ErrnoException) => {
      if (error.code !== "ENOENT") throw error
    })
    if (stat && !stat.isDirectory() && !stat.isFile()) throw denied(root)
    // Ripgrep's globs don't apply to explicit files. Authorize the requested
    // path and its target before giving either to ripgrep.
    await permissions.read(root)
    if (path !== root) await permissions.read(path)
    if (!stat || stat.isDirectory()) {
      const policy = permissions.search(path)
      if (policy.kind === "deny") throw denied(root)
      if (policy.kind === "exclude") {
        for (const excluded of policy.denyRead) denyRead.add(excluded)
      }
    }
    approved.push(path)
  }
  ctx.signal?.throwIfAborted()

  // Anchored ripgrep globs are relative to its working directory. Rebase
  // when a requested search includes exclusions outside the session cwd.
  let anchor = cwd
  for (const path of denyRead) {
    while (!containsPath(anchor, path) || !relative(anchor, path)) {
      const parent = dirname(anchor)
      if (parent === anchor) throw denied(path)
      anchor = parent
    }
  }
  return {
    cmd: rg,
    cwd: anchor,
    exclude: exclude(anchor, [...denyRead]),
    paths: approved.map((path) => (path === anchor && anchor === cwd ? "." : path)),
  }
}

function denied(path: string) {
  return new AiError({
    code: "PERMISSION_DENIED",
    message: `Cannot safely search ${path}. Narrow the search to an allowed path.`,
  })
}

export function exclude(cwd: string, paths: readonly string[]): string[] {
  return paths.map((path) => {
    const name = relative(cwd, path)
    if (!name || !containsPath(cwd, path) || /[\r\n]/.test(name)) {
      throw new Error(`Cannot express ripgrep exclusion for ${JSON.stringify(path)}`)
    }
    const literal = name
      .replaceAll(/[\\*?[\]{},]/g, String.raw`\$&`)
      .replace(/ +$/, (spaces) => spaces.replaceAll(" ", String.raw`\ `))
    return `/${literal}`
  })
}
