import type { Action } from "../../tui/src/input/actions.ts"

import { join } from "pathe"
import { Node, Project, SyntaxKind } from "ts-morph"
import { Actions } from "../../tui/src/input/actions.ts"
import { defaultActions } from "../../tui/src/input/defaults.ts"
import { workspace } from "./utils.ts"

type WidgetDoc = {
  name: string
  props?: string | string[]
  events?: string
  className?: string
}

const widgets: WidgetDoc[] = [
  { events: "AutocompleteEvents", name: "autocomplete", props: "AutocompleteOptions" },
  { name: "box", props: "BoxStyle" },
  { name: "button", props: "ButtonProps" },
  { name: "code", props: "CodeState" },
  { name: "completions" },
  { name: "diff", props: "DiffState" },
  { name: "divider", props: "DividerState" },
  { name: "each", props: "EachProps" },
  { name: "image", props: "ImageState" },
  { className: "Input", events: "InputEvents", name: "input", props: "InputState" },
  { name: "log", props: "LogState" },
  { name: "markdown", props: "MarkdownState" },
  { events: "OverlayEvents", name: "overlay", props: "OverlayState" },
  { name: "picker", props: ["PickerSelectProps", "PickerTreeProps"] },
  { name: "progress", props: "ProgressState" },
  { name: "responsive", props: "ResponsiveQuery" },
  { className: "Select", events: "SelectEvents", name: "select", props: "SelectState" },
  { name: "show", props: ["ShowBranch", "ShowGuard"] },
  { name: "spinner", props: "SpinnerState" },
  { name: "text", props: "TextStyle" },
  { name: "tree", props: "TreeProps" },
  { name: "widget" },
]

const cell = (value: string) => value.replace(/\s+/g, " ").replaceAll("|", String.raw`\|`)
const code = (value: string) => `\`${cell(value).replaceAll("`", "&#96;")}\``

export function actionBindings(action: Action): string[] {
  const vim = new Map<string, string[]>()
  for (const [mode, keys] of Object.entries(action.vim ?? {})) {
    for (const key of keys) vim.set(key, [...(vim.get(key) ?? []), mode])
  }
  return [
    ...(action.keys ?? []).map((key) => `${code(key)} (non-Vim)`),
    ...[...vim].map(([key, modes]) => `${code(key)} (${modes.join(", ")})`),
  ]
}

export function widgetReferences(): Record<string, string> {
  const project = new Project({ skipAddingFilesFromTsConfig: true })

  return Object.fromEntries(
    widgets
      .filter(({ props }) => props !== undefined)
      .map(({ name, props, events, className }) => {
        const source = project.addSourceFileAtPath(
          join(workspace, `packages/tui/src/widgets/${name}.ts`)
        )
        const lines: string[] = []
        function table(heading: string, type: string) {
          lines.push(`## ${heading}`, "", "| Name | Type | Description |", "| --- | --- | --- |")
          const declaration = source.getInterface(type)
          const alias = source.getTypeAlias(type)
          if (!declaration && !alias) throw new Error(`Missing widget type ${type}`)
          const properties = declaration?.getProperties() ?? []
          if (alias) {
            const node = alias.getTypeNodeOrThrow()
            if (Node.isTypeLiteral(node)) properties.push(...node.getProperties())
            else if (Node.isIntersectionTypeNode(node)) {
              for (const part of node.getTypeNodes())
                if (Node.isTypeLiteral(part)) properties.push(...part.getProperties())
            }
            lines.splice(-2, 2, "```ts", alias.getText(), "```", "")
            if (!properties.length) return
            lines.push("| Name | Type | Description |", "| --- | --- | --- |")
          }
          for (const prop of properties) {
            const doc = prop
              .getJsDocs()
              .map((entry) => entry.getDescription().trim())
              .filter(Boolean)
              .join(" ")
            const label = prop.getName() + (prop.hasQuestionToken() ? "?" : "")
            lines.push(
              `| ${code(label)} | ${code(prop.getTypeNodeOrThrow().getText())} | ${cell(doc)} |`
            )
          }
          lines.push("")
        }
        for (const prop of typeof props === "string" ? [props] : (props ?? []))
          table(Array.isArray(props) ? `Props: ${prop}` : "Props", prop)
        if (events) table("Events", events)
        if (className) {
          const defaults = new Actions()
          defaults.register(defaultActions)
          const actions = source
            .getClassOrThrow(className)
            .getPropertyOrThrow("actions")
            .getInitializerIfKindOrThrow(SyntaxKind.SatisfiesExpression)
            .getExpression()
            .asKindOrThrow(SyntaxKind.ObjectLiteralExpression)
          lines.push(
            "## Actions",
            "",
            "| Action | Description | Command | Default keys |",
            "| --- | --- | --- | --- |"
          )
          for (const action of actions.getProperties().filter(Node.isPropertyAssignment)) {
            const nameNode = action.getNameNode()
            const id = Node.isStringLiteral(nameNode)
              ? nameNode.getLiteralValue()
              : action.getName()
            const def = defaults.get(id)
            const keys = def ? actionBindings(def) : []
            lines.push(
              `| ${code(id)} | ${cell(def?.desc ?? "")} | ${def?.cmd ? code(`/${def.cmd}`) : "—"} | ${keys.length ? keys.join(", ") : "—"} |`
            )
          }
        }
        return [`${name}.md`, lines.join("\n")]
      })
  )
}
