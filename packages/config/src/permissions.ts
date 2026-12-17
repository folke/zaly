import type { Config, ResolvedConfig } from "./types.ts"

/** Combine scoped rule lists so a higher-priority list cannot erase a deny. */
export function resolvePermissions(
  merged: ResolvedConfig["permissions"],
  ...layers: Config["permissions"][]
): ResolvedConfig["permissions"] {
  const permissions = { ...merged }
  for (const kind of ["bash", "read", "write", "network"] as const) {
    const rules = permissions[kind]
    if (!rules) continue
    permissions[kind] = { ...rules }
    for (const effect of ["allow", "deny"] as const) {
      const lists = layers
        .map((layer) => layer?.[kind]?.[effect])
        .filter((list) => list !== undefined)
      if (lists.length && lists.every(Array.isArray))
        permissions[kind][effect] = [...new Set(lists.flat())]
    }
  }
  if (permissions.mcp?.tools) {
    const tools = { ...permissions.mcp.tools }
    for (const effect of ["allow", "deny"] as const) {
      const lists = layers.flatMap((layer) => layer?.mcp?.tools?.[effect] ?? [])
      if (lists.length) tools[effect] = [...new Set(lists)]
    }
    permissions.mcp = { ...permissions.mcp, tools }
  }
  return permissions
}
