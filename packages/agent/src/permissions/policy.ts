import { normPath } from "@zaly/shared"
import { lstatSync, realpathSync } from "node:fs"
import { basename, dirname, join } from "pathe"
import { validHostRule } from "./hosts.ts"

export function containsPath(root: string, path: string): boolean {
  if (process.platform === "win32") {
    root = root.toLowerCase()
    path = path.toLowerCase()
  }
  return path === root || path.startsWith(root.endsWith("/") ? root : `${root}/`)
}

/** Resolve existing ancestors too, so new files under a symlink obey target policy. */
export function canonicalPath(path: string): string {
  try {
    return normPath(realpathSync(path))
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error
    if (lstatSync(path, { throwIfNoEntry: false })?.isSymbolicLink()) throw error
    const parent = dirname(path)
    if (parent === path) throw error
    return join(canonicalPath(parent), basename(path))
  }
}

export function validatePermissionPaths(input: unknown): void {
  if (input === undefined) return
  if (!input || typeof input !== "object" || Array.isArray(input)) {
    throw new Error("permissions must be an object")
  }
  for (const [scope, rules] of Object.entries(input)) {
    if (scope === "preset") {
      if (!["strict", "readonly", "permissive", "yolo"].includes(rules)) {
        throw new Error(`Unknown permission preset: ${String(rules)}`)
      }
      continue
    }
    if (scope === "mcp") {
      if (!rules || typeof rules !== "object" || Array.isArray(rules))
        throw new Error("permissions.mcp must be an object")
      for (const [category, rule] of Object.entries(rules)) {
        if (category !== "tools" || !rule || typeof rule !== "object" || Array.isArray(rule))
          throw new Error("permissions.mcp accepts only a tools rule object")
        for (const [effect, patterns] of Object.entries(rule)) {
          if (
            (effect !== "allow" && effect !== "deny") ||
            !Array.isArray(patterns) ||
            patterns.some(
              (pattern) =>
                typeof pattern !== "string" || !pattern.trim() || /^[!]|[\x00-\x1f]/.test(pattern)
            )
          )
            throw new Error(`permissions.mcp.tools.${effect} must be a list of MCP action patterns`)
        }
      }
      continue
    }
    if (scope !== "read" && scope !== "write" && scope !== "network" && scope !== "bash") {
      throw new Error(
        `Unknown permissions.${scope}; use bash, read, write, network, or mcp with allow/deny lists`
      )
    }
    if (!rules || typeof rules !== "object" || Array.isArray(rules)) {
      throw new Error(`permissions.${scope} must contain allow/deny path lists`)
    }
    for (const [effect, paths] of Object.entries(rules)) {
      if ((effect !== "allow" && effect !== "deny") || !Array.isArray(paths)) {
        throw new Error(`permissions.${scope}.${effect} must be an allow/deny path list`)
      }
      for (const path of paths) {
        if (scope === "network") {
          if (typeof path !== "string" || !validHostRule(path, effect === "deny")) {
            throw new Error(
              `permissions.${scope}.${effect}: invalid host pattern ${JSON.stringify(path)}`
            )
          }
          continue
        }
        if (scope === "read" && effect === "allow" && path === "*") continue
        if (
          typeof path !== "string" ||
          !path.trim() ||
          (process.platform !== "win32" && path.includes("\\")) ||
          /[*?[\]{}\x00-\x1f]/.test(path) ||
          path.startsWith("//") ||
          (path.startsWith("~") && path !== "~" && !path.startsWith("~/"))
        ) {
          throw new Error(
            `permissions.${scope}.${effect}: expected a literal path, got ${JSON.stringify(path)}`
          )
        }
      }
    }
  }
}
