import type { Action, Actions } from "@zaly/tui"

import { capitalize } from "@zaly/tui/text"

/** Build help from the current catalog and enabled editor integration. */
export function help(actions: Actions, opts: { vim?: boolean } = {}) {
  const grouped = new Map<string, Action[]>()
  for (const info of actions.list()) {
    const name = info.id.split(".")[0] ?? "general"
    let group = grouped.get(name)
    if (group === undefined) grouped.set(name, (group = []))
    group.push(info)
  }
  const rows: string[] = ["# Help", ""]
  const groupNames = [...grouped.keys()].toSorted((a, b) => a.localeCompare(b))
  for (const group of groupNames) {
    const cells: string[][] = []
    for (const info of grouped.get(group) ?? []) {
      const bindings = new Map<string, string[]>()
      for (const key of info.keys ?? []) {
        if (!opts.vim && key.mode.length && !key.mode.includes("none")) continue
        let modes = ""
        if (opts.vim)
          modes = key.mode.length
            ? key.mode.map((mode) => (mode === "none" ? "default" : mode)).join(", ")
            : "all"
        const keys = bindings.get(modes) ?? []
        keys.push(`\`${key.keys}\``)
        bindings.set(modes, keys)
      }
      if (!bindings.size && !info.cmd) continue
      if (!bindings.size) bindings.set("", [])
      let first = true
      for (const [mode, keys] of bindings) {
        cells.push([
          first && info.cmd ? `\`/${info.cmd}\`` : "",
          keys.join(" / "),
          mode,
          first ? (info.desc ?? "") : "",
        ])
        first = false
      }
    }
    if (!cells.length) continue
    const used = [0, 1, 2, 3].map(
      (i) => (i !== 2 || !!opts.vim) && cells.some((c) => c[i].length > 0)
    )
    cells.unshift(["---", "---", "---", "---"])
    cells.unshift(["Action", "Keys", "Mode", "Description"])
    rows.push(`## ${capitalize(group)}`)
    for (const row of cells) rows.push(`| ${row.filter((_, i) => used[i]).join(" | ")} |`)
    rows.push("")
  }
  return rows.join("\n").trimEnd()
}
