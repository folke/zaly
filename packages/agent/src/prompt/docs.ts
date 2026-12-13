import { basename, resolve } from "pathe"

export function prompt(): string {
  const myDir = import.meta.dirname
  const isDist = basename(myDir) === "dist"
  const docs = isDist ? resolve(myDir, "docs") : resolve(myDir, "../../../../docs")
  const tui = isDist ? resolve(docs, "tui") : resolve(myDir, "../../../tui/docs")
  return `
## Docs

When helping with zaly, consult the bundled Markdown docs.
They match the installed version.

- Main docs: ${docs} (https://zaly.dev/**)
- Tui docs: ${tui} (https://zaly.dev/tui/**)
- Building a plugin: start with extend/building-plugins.md.
- Exact plugin signatures and events: reference/plugin-api.md and
  reference/plugin-events.md.
- Terminal widgets: browse widgets/ under the TUI docs.
- Command templates: extend/commands.md.
- Other topics: browse configuration/, guide/, or reference/.

Read the relevant page before writing examples or assuming API behavior.
`.trim()
}
