import type {
  ClassDeclaration,
  GetAccessorDeclaration,
  MethodDeclaration,
  PropertyAssignment,
  SetAccessorDeclaration,
} from "ts-morph"

import { join } from "pathe"
import { Node, Project, Scope, SyntaxKind, ts } from "ts-morph"
import { workspace } from "./utils.ts"

type Member = GetAccessorDeclaration | SetAccessorDeclaration | MethodDeclaration

function publicMembers(cls: ClassDeclaration): Member[] {
  return cls
    .getMembers()
    .filter(
      (member): member is Member =>
        (Node.isGetAccessorDeclaration(member) ||
          Node.isSetAccessorDeclaration(member) ||
          Node.isMethodDeclaration(member)) &&
        !member.getName().startsWith("#") &&
        member.getScope() === Scope.Public &&
        !member.isStatic()
    )
}

function description(node: Member | PropertyAssignment): string {
  const parts: string[] = []
  for (const doc of ts.getJSDocCommentsAndTags(node.compilerNode)) {
    if (!ts.isJSDoc(doc)) continue
    const prose = ts.getTextOfJSDocComment(doc.comment)?.trim()
    if (prose) parts.push(prose)
    for (const tag of doc.tags ?? []) {
      const text = ts.getTextOfJSDocComment(tag.comment)?.trim()
      if (!text) continue
      if (ts.isJSDocParameterTag(tag))
        parts.push(`**\`${tag.name.getText()}\`:** ${text.replace(/^-\s*/, "")}`)
      else if (ts.isJSDocReturnTag(tag)) parts.push(`**Returns:** ${text}`)
      else if (ts.isJSDocThrowsTag(tag)) parts.push(`**Throws:** ${text}`)
    }
  }
  return parts.join("\n\n")
}

function signature(member: Member): string {
  const name = member.getName()
  const type = Node.isSetAccessorDeclaration(member)
    ? undefined
    : (member.getReturnTypeNode()?.getText() ??
      member.getReturnType().getText(member, ts.TypeFormatFlags.UseAliasDefinedOutsideCurrentScope))
  if (Node.isGetAccessorDeclaration(member)) return `${name}: ${type}`
  const params = member.getParameters().map((param) => {
    const optional = param.isOptional() && !param.isRestParameter() ? "?" : ""
    return `${param.isRestParameter() ? "..." : ""}${param.getName()}${optional}: ${param.getTypeNodeOrThrow().getText()}`
  })
  if (Node.isSetAccessorDeclaration(member)) return `set ${name}(${params.join(", ")})`
  const generics = member.getTypeParameters().map((param) => param.getText())
  return `${name}${generics.length ? `<${generics.join(", ")}>` : ""}(${params.join(", ")}): ${type}`
}

export function pluginReference(): { api: string; events: string } {
  const project = new Project({
    skipAddingFilesFromTsConfig: true,
    tsConfigFilePath: join(workspace, "tsconfig.json"),
  })
  const dir = join(workspace, "packages/plugin/src/api")
  const api = project.addSourceFileAtPath(join(dir, "api.ts")).getClassOrThrow("PluginApi")
  const events = project
    .addSourceFileAtPath(join(dir, "events.ts"))
    .getVariableDeclarationOrThrow("events")
    .getInitializerIfKindOrThrow(SyntaxKind.ObjectLiteralExpression)
  const lines: string[] = []

  function render(heading: string, members: Member[], intro?: string) {
    lines.push(`## ${heading}`, "")
    if (intro) lines.push(intro, "")
    for (const name of new Set(members.map((member) => member.getName()))) {
      const entries = members.filter((member) => member.getName() === name)
      lines.push(`### ${heading}.${name}`, "", "```ts", ...entries.map(signature), "```", "")
      for (const entry of entries) {
        const doc = description(entry)
        if (doc) lines.push(doc, "")
      }
    }
  }

  const members = api.getGetAccessors()
  const domains = members.flatMap((getter) => {
    const declaration = getter
      .getReturnType()
      .getSymbol()
      ?.getDeclarations()
      .find(Node.isClassDeclaration)
    return declaration?.getSourceFile().getDirectoryPath() === dir ? [{ declaration, getter }] : []
  })
  render("api", [
    ...members.filter((member) => !domains.some(({ getter }) => getter === member)),
    ...api.getMethods(),
  ])
  for (const { declaration, getter } of domains.toSorted((a, b) =>
    a.getter.getName().localeCompare(b.getter.getName())
  )) {
    render(`api.${getter.getName()}`, publicMembers(declaration), description(getter))
  }
  const themes = project.getSourceFileOrThrow(join(dir, "themes.ts")).getClassOrThrow("ThemesApi")
  render("api.ui.themes", publicMembers(themes))
  const terminal = project
    .getSourceFileOrThrow(join(dir, "terminal.ts"))
    .getClassOrThrow("TerminalApi")
  render("api.ui.terminal", publicMembers(terminal))

  const groups = new Map<string, string[]>()
  for (const prop of events.getProperties().filter(Node.isPropertyAssignment)) {
    const call = prop.getInitializerIfKindOrThrow(SyntaxKind.CallExpression)
    const options = call.getArguments()[1]?.asKind(SyntaxKind.ObjectLiteralExpression)
    const enabled = (key: string) =>
      options
        ?.getProperty(key)
        ?.asKind(SyntaxKind.PropertyAssignment)
        ?.getInitializer()
        ?.getKind() === SyntaxKind.TrueKeyword
    const doc = description(prop)
      .replace(/\r?\n/g, " ")
      .replaceAll("|", String.raw`\|`)
    const name = prop.getNameNode()
    const event = Node.isStringLiteral(name) ? name.getLiteralValue() : prop.getName()
    const prefix = event.split(":")[0] ?? event
    const group = groups.get(prefix) ?? []
    groups.set(prefix, group)
    group.push(
      `| \`${event}\` | ${enabled("mutable") ? "Yes" : "No"} | ${enabled("abortable") ? "Yes" : "No"} | ${doc} |`
    )
  }
  const eventLines = [
    'Use `ApiEvent<"event:name">` from `@zaly/plugin` for the event\'s typed payload.',
    "",
  ]
  for (const [prefix, rows] of groups) {
    eventLines.push(
      `## ${prefix}`,
      "",
      "| Event | Mutable | Abortable | Description |",
      "| --- | --- | --- | --- |",
      ...rows,
      ""
    )
  }
  return { api: lines.join("\n"), events: eventLines.join("\n") }
}
