import type { ResourceFilter } from "@zaly/config"

import { RESOURCE_TYPES, ResourceMatcher } from "@zaly/config"

export function isMcpPath(path: string) {
  return path === "mcp" || path.startsWith("mcp/")
}

/** Replace the edited selection while retaining rules owned by another view. */
export function selectionFilter(
  filter: ResourceFilter,
  selection: ReadonlyMap<string, boolean>,
  opts: { compact?: boolean; forceInclude?: boolean; include?: string[]; exclude?: string[] } = {}
): ResourceFilter {
  const include: string[] = []
  const exclude: string[] = []
  for (const [path, enabled] of selection) (enabled ? include : exclude).push(path)
  const next = { ...filter }
  delete next.include
  delete next.exclude
  if (!opts.compact || filter.default === false || include.length <= exclude.length)
    next.include = include
  else if (exclude.length) next.exclude = exclude
  if (opts.include?.length && (next.include || !opts.compact || opts.forceInclude))
    next.include = [...(next.include ?? include), ...opts.include]
  if (opts.exclude?.length) next.exclude = [...(next.exclude ?? []), ...opts.exclude]
  return next
}

export function looseSelectionFilter(
  filter: ResourceFilter,
  selection: ReadonlyMap<string, boolean>,
  current: ResourceFilter | undefined,
  user: boolean
) {
  const include = current?.include?.filter(isMcpPath) ?? (user ? ["mcp/**"] : [])
  const exclude = current?.exclude?.filter(isMcpPath) ?? []
  const next = selectionFilter(filter, selection, {
    compact: true,
    exclude,
    forceInclude: current?.include !== undefined,
    include,
  })
  if (!next.include && current?.include)
    next.include = [...selection].filter(([, enabled]) => enabled).map(([path]) => path)
  return next
}

function nonMcp(pattern: string) {
  return !isMcpPath(pattern) && !/[*!?[\]{}()|]/.test(pattern.split("/")[0] ?? "")
}

function toolServer(path: string) {
  return path.includes("/tools/") ? path.split("/tools/")[0] : undefined
}

export function mcpSelectionFilter(
  filter: ResourceFilter,
  paths: ReadonlySet<string>,
  changes: ReadonlyMap<string, boolean>,
  opts: { servers: readonly string[]; user: boolean }
) {
  const { servers, user } = opts
  const matcher = new ResourceMatcher("", { ...filter, default: user })
  const selection = new Map(
    [...paths].map((path) => [path, changes.get(path) ?? matcher.selected(`/${path}`)])
  )
  const edited = new Set([...changes.keys()].map(toolServer).filter(Boolean))
  const discovered = new Set([...paths].map(toolServer).filter(Boolean))
  const untouchedTools = (pattern: string) => {
    const server = toolServer(pattern)
    return isMcpPath(pattern) && !!server && !edited.has(server) && !discovered.has(server)
  }
  const include = filter.include ?? (user ? RESOURCE_TYPES.map((type) => `${type}/**`) : [])
  const unavailable =
    user && !filter.include
      ? servers.filter((server) => !discovered.has(server)).map((server) => `${server}/tools/**`)
      : []
  const next = selectionFilter(filter, selection, {
    exclude: (filter.exclude ?? []).filter((pattern) => nonMcp(pattern) || untouchedTools(pattern)),
    include: [
      ...include.filter((pattern) => nonMcp(pattern) || untouchedTools(pattern)),
      ...unavailable,
    ],
  })
  next.include = [...new Set(next.include)].toSorted()
  next.exclude ??= []
  return next
}
