import type { ResourceFilter, ResourceType } from "@zaly/config"

import { ResourceMatcher } from "@zaly/config"

/** Choose one side of a complete selection, omitting a list when defaults suffice. */
export function compactRules(
  selection: ReadonlyMap<string, boolean>,
  defaultOn: boolean
): string[] | undefined {
  const selected: string[] = []
  const excluded: string[] = []
  for (const [name, enabled] of selection) (enabled ? selected : excluded).push(name)
  if (!defaultOn) return selected.length ? selected.toSorted() : undefined
  if (!selected.length) return []
  if (!excluded.length) return undefined
  return selected.length <= excluded.length
    ? selected.toSorted()
    : excluded.toSorted().map((name) => `!${name}`)
}

/** Save only edited categories; unrelated resource rules remain unchanged. */
export function selectionFilter(
  filter: ResourceFilter,
  selection: ReadonlyMap<string, boolean>,
  changed: ReadonlySet<ResourceType>,
  defaultOn = true
): ResourceFilter {
  const next = { ...filter }
  for (const type of changed) {
    const values = new Map(
      [...selection]
        .filter(([path]) => path.startsWith(`${type}/`))
        .map(([path, enabled]) => [path.slice(type.length + 1), enabled])
    )
    const rules = compactRules(values, defaultOn)
    if (rules === undefined) delete next[type]
    else next[type] = rules
  }
  return next
}

/** Replace one server's complete tool selection, preserving other namespaces. */
export function toolRules(
  rules: readonly string[] | undefined,
  selection: ReadonlyMap<string, boolean>,
  defaultOn: boolean
): string[] | undefined {
  const first = selection.keys().next().value
  if (!first) return rules ? [...rules] : undefined
  const prefix = `${first.split(".")[0]}.`
  const previous = rules ?? (defaultOn ? ["**"] : [])
  const selected = [...selection]
    .filter(([, enabled]) => enabled)
    .map(([name]) => name)
    .toSorted()
  const excluded = [...selection]
    .filter(([, enabled]) => !enabled)
    .map(([name]) => `!${name}`)
    .toSorted()
  if (rules === undefined && (defaultOn ? !excluded.length : !selected.length)) return
  const inherited = previous.filter(
    (rule) => !(rule.startsWith("!") ? rule.slice(1) : rule).startsWith(prefix)
  )
  const initial = previous[0]?.startsWith("!") ?? false
  if (initial !== (inherited[0]?.startsWith("!") ?? false))
    inherited.unshift(initial ? "**" : "!**")
  const baseline = new ResourceMatcher(inherited)
  const whitelist = [`!${prefix}*`, ...selected]
  const blacklist = [
    ...(selected.some((name) => !baseline.match(name)) ? [`${prefix}*`] : []),
    ...excluded,
  ]
  const compact = whitelist.length <= blacklist.length ? whitelist : blacklist
  if (!inherited.length) {
    if (!selected.length) return defaultOn ? [] : undefined
    if (selected.length <= excluded.length) return selected
  }
  const next = [...inherited, ...compact]
  if (next[0] === "**" && next[1]?.startsWith("!")) next.shift()
  if (defaultOn && next.length === 1 && next[0] === "**") return
  return next
}
