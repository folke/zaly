import type { ActionDef } from "@zaly/tui"
import type { ArgDef } from "citty"
import type { App } from "../../cli/src/app/app.ts"

import { copyFile, mkdir, readFile, readdir, writeFile } from "node:fs/promises"
import { join } from "pathe"
import { toolRegistry } from "../../agent/src/tools/registry.ts"
import { appActions } from "../../cli/src/app/actions.ts"
import { Cli, mainCommand } from "../../cli/src/cli.ts"
import { modelsCommand } from "../../cli/src/commands/models.ts"
import { Actions } from "../../tui/src/input/actions.ts"
import { defaultActions } from "../../tui/src/input/defaults.ts"
import { pluginReference } from "./docs-plugin.ts"
import { settingsReference } from "./docs-settings.ts"
import { widgetReferences } from "./docs-widgets.ts"
import { workspace } from "./utils.ts"

export { schemaType, settingsReference } from "./docs-settings.ts"

export const referenceRegions: Record<string, string> = {
  "cli.md": "cli",
  "commands.md": "commands",
  "keybindings.md": "keys",
  "plugin-api.md": "plugin-api",
  "plugin-events.md": "plugin-events",
  "settings.md": "settings",
  "tools.md": "tools",
}
const code = (value: unknown) => `\`${String(value).replaceAll("`", "&#96;")}\``
const prose = (value: string) => value.replaceAll("<", "&lt;").replaceAll(">", "&gt;")
const cell = (value: string) =>
  prose(value)
    .replaceAll("|", String.raw`\|`)
    .replaceAll("\n", " ")
const json = (value: unknown) => `\n\`\`\`json\n${JSON.stringify(value, undefined, 2)}\n\`\`\`\n`

export async function referencePages(): Promise<Record<string, string>> {
  // Construct metadata only: action handlers and CLI setup/run hooks are never executed.
  const actions: Record<string, ActionDef> = {
    ...defaultActions,
    ...appActions({ app: { renderer: { terminal: { mouse: true } } } as App }),
  }
  const commands: string[] = []
  for (const [id, action] of Object.entries(actions).toSorted(([a], [b]) => a.localeCompare(b))) {
    if (!action.cmd || action.hidden) continue
    commands.push(`## /${action.cmd}`, "", prose(action.desc ?? ""), "", `Action: ${code(id)}`, "")
    for (const [name, arg] of Object.entries(action.args ?? {}))
      commands.push(
        `- ${code(arg.positional ? name : `--${name}`)}: ${prose(arg.desc ?? "")} (${arg.type})`
      )
    commands.push("")
  }
  const keys = ["| Action | Keys | Description |", "| --- | --- | --- |"]
  const actionCatalog = new Actions()
  actionCatalog.register(actions)
  for (const action of actionCatalog.list().toSorted((a, b) => a.id.localeCompare(b.id))) {
    const bindings = action.keys?.map(
      (binding) =>
        `${code(binding.keys)}${binding.mode.length ? ` (${cell(binding.mode.join(", "))})` : ""}`
    )
    if (!bindings?.length) continue
    keys.push(`| ${code(action.id)} | ${bindings.join(", ")} | ${cell(action.desc ?? "")} |`)
  }
  const flags: string[] = []
  for (const [name, command] of [
    ["zaly", mainCommand()],
    ["zaly models", modelsCommand(new Cli())],
  ] as const) {
    flags.push(`## ${name}`, "", "| Argument | Type | Description |", "| --- | --- | --- |")
    for (const [key, arg] of Object.entries(command.args ?? {}) as [string, ArgDef][]) {
      const alias = "alias" in arg ? arg.alias : undefined
      const aliases = alias
        ? (Array.isArray(alias) ? alias : [alias]).map((value) =>
            code(`${value.length === 1 ? "-" : "--"}${value}`)
          )
        : []
      const type = arg.type === "enum" ? (arg.options?.join(", ") ?? "enum") : arg.type
      flags.push(
        `| ${[code(arg.type === "positional" ? key : `--${key}`), ...aliases].join(", ")} | ${code(type)} | ${cell(arg.description ?? "")} |`
      )
    }
    flags.push("")
  }
  const tools: string[] = []
  const catalog = await Promise.all(
    [...toolRegistry.keys()]
      .toSorted()
      .map(async (name) => ({ name, tool: await toolRegistry.load(name) }))
  )
  for (const { name, tool } of catalog)
    tools.push(`## ${name}`, "", prose(tool.desc ?? ""), "", "### Parameters", json(tool.params))
  const plugin = pluginReference()
  return {
    "cli.md": flags.join("\n"),
    "commands.md": commands.join("\n"),
    "keybindings.md": keys.join("\n"),
    "plugin-api.md": plugin.api,
    "plugin-events.md": plugin.events,
    "settings.md": settingsReference(),
    "tools.md": tools.join("\n"),
  }
}

export function updateRegion(source: string, name: string, contents: string): string {
  const markers = [...source.matchAll(/^<!-- ([\w-]+):(start|end) -->(?=\r?$)/gm)]
  const own = markers.filter((marker) => marker[1] === name)
  const [start, end] = own
  if (own.length !== 2 || start[2] !== "start" || end[2] !== "end") {
    throw new Error(`Expected one ordered pair of ${name}:start / ${name}:end markers`)
  }
  if (markers.some((marker) => marker.index > start.index && marker.index < end.index)) {
    throw new Error(`Nested or mismatched markers inside ${name}`)
  }
  const newline = source.includes("\r\n") ? "\r\n" : "\n"
  const body = contents.trimEnd().replace(/\r?\n/g, newline)
  return `${source.slice(0, start.index + start[0].length)}${newline}${body}${newline}${source.slice(end.index)}`
}

export async function writeReferencePages(
  dir: string,
  pages: Record<string, string>,
  regions = referenceRegions
): Promise<void> {
  // Validate every region before writing so malformed markers cannot cause partial updates.
  const updates = await Promise.all(
    Object.entries(pages).map(async ([name, contents]) => {
      const path = join(dir, name)
      const before = await readFile(path, "utf8")
      return { after: updateRegion(before, regions[name], contents), before, path }
    })
  )
  await Promise.all(
    updates
      .filter(({ before, after }) => before !== after)
      .map(({ path, after }) => writeFile(path, after))
  )
}

export async function generateDocs(dir = join(workspace, "docs/reference")): Promise<void> {
  await writeReferencePages(dir, await referencePages())
}

async function publishSchemas() {
  const destination = join(workspace, "docs/public/schemas")
  await mkdir(destination, { recursive: true })
  await Promise.all(
    ["config", "tui"].map(async (pkg) => {
      const source = join(workspace, "packages", pkg, "assets/schemas")
      const files = await readdir(source)
      await Promise.all(
        files
          .filter((file) => file.endsWith(".schema.json"))
          .map((file) => copyFile(join(source, file), join(destination, file)))
      )
    })
  )
}

if (import.meta.main) {
  await generateDocs()
  await publishSchemas()
  const pages = widgetReferences()
  await writeReferencePages(
    join(workspace, "packages/tui/docs/widgets"),
    pages,
    Object.fromEntries(Object.keys(pages).map((page) => [page, "widget-reference"]))
  )
}
