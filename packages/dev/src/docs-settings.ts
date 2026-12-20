import { permissionPresets, permissiveWritePaths } from "../../agent/src/permissions/presets.ts"
import ConfigSchema from "../../config/assets/schemas/config.schema.json" with { type: "json" }
import { defaultSettings } from "../../config/src/defaults.ts"

type Schema = {
  type?: string
  description?: string
  enum?: unknown[]
  const?: unknown
  properties?: Record<string, Schema | undefined>
  items?: Schema
  required?: string[]
  $ref?: string
  anyOf?: Schema[]
  oneOf?: Schema[]
  additionalProperties?: boolean | Schema
}

const code = (value: string) => `\`${value.replaceAll("`", "&#96;")}\``
const prose = (value: string) => value.replaceAll("<", "&lt;").replaceAll(">", "&gt;")
const cell = (value: string) =>
  prose(value)
    .replaceAll("|", String.raw`\|`)
    .replaceAll("\n", " ")
const refName = (ref: string) =>
  decodeURIComponent(ref.split("/").at(-1) ?? "unknown")
    .replaceAll("~1", "/")
    .replaceAll("~0", "~")
const propertyName = (name: string) =>
  /^[A-Za-z_$][\w$]*$/.test(name) ? name : JSON.stringify(name)
const anchor = (name: string) => `type-${name.toLowerCase().replaceAll(/[^a-z0-9-]/g, "-")}`

/** Render the schema as a readable type without expanding named references. */
export function schemaType(schema: Schema, depth = 0): string {
  if ("const" in schema) return JSON.stringify(schema.const)
  if (schema.enum) return schema.enum.map((value) => JSON.stringify(value)).join(" | ")
  if (schema.$ref) return refName(schema.$ref)
  if (schema.type === "array") return `Array<${schemaType(schema.items ?? {}, depth)}>`
  const variants = schema.anyOf ?? schema.oneOf
  if (variants) return variants.map((variant) => schemaType(variant, depth)).join(" | ")
  if (schema.properties) {
    if (depth > 0) return "object"
    const indent = "  ".repeat(depth)
    const required = new Set(schema.required)
    const fields = Object.entries(schema.properties).flatMap(([name, value]) =>
      value
        ? [
            `${indent}  ${propertyName(name)}${required.has(name) ? "" : "?"}: ${schemaType(value, depth + 1)};`,
          ]
        : []
    )
    return fields.length ? `{\n${fields.join("\n")}\n${indent}}` : "Record<string, never>"
  }
  if (schema.type === "object" && typeof schema.additionalProperties === "object")
    return `Record<string, ${schemaType(schema.additionalProperties, depth)}>`
  if (schema.type === "object")
    return schema.additionalProperties === false
      ? "Record<string, never>"
      : "Record<string, unknown>"
  return schema.type ?? "unknown"
}

export function settingsReference(): string {
  const definitions = ConfigSchema.definitions as Record<string, Schema | undefined>
  const root = ConfigSchema as Schema
  const used = new Set<string>()
  const collect = (schema: Schema) => {
    if (schema.$ref) {
      const name = refName(schema.$ref)
      if (used.has(name)) return
      const target = definitions[name]
      if (!target) throw new Error(`Missing settings schema definition: ${name}`)
      used.add(name)
      collect(target)
    }
    for (const value of Object.values(schema.properties ?? {})) if (value) collect(value)
    for (const value of schema.anyOf ?? schema.oneOf ?? []) collect(value)
    if (schema.items) collect(schema.items)
    if (typeof schema.additionalProperties === "object") collect(schema.additionalProperties)
  }
  collect(root)
  const deref = (schema: Schema): Schema =>
    schema.$ref
      ? { ...deref(definitions[refName(schema.$ref)]!), ...schema, $ref: undefined }
      : schema
  const links = (schema: Schema): string => {
    const names = new Set<string>()
    const visit = (value: Schema) => {
      if (value.$ref) names.add(refName(value.$ref))
      for (const child of Object.values(value.properties ?? {})) if (child) visit(child)
      for (const child of value.anyOf ?? value.oneOf ?? []) visit(child)
      if (value.items) visit(value.items)
      if (typeof value.additionalProperties === "object") visit(value.additionalProperties)
    }
    visit(schema)
    return [...names].map((name) => `[${code(name)}](#${anchor(name)})`).join(", ")
  }
  const typeBlock = (schema: Schema, name: string) => {
    const declaration = `\`\`\`ts\n${propertyName(name)}?: ${schemaType(schema)};\n\`\`\``
    const related = links(schema)
    return related ? `${declaration}\n\nTypes: ${related}` : declaration
  }
  const lines: string[] = []
  const defaults = { ...defaultSettings, editor: undefined } as Record<string, unknown>
  const describe = (schema: Schema, value: unknown, path: string) => {
    const resolved = deref(schema)
    if (resolved.description) lines.push(prose(resolved.description), "")
    if (value !== undefined && !resolved.properties)
      lines.push(
        `**Default:** ${path === "system.npm" ? "runtime-dependent" : code(JSON.stringify(value))}`,
        ""
      )
  }
  const properties = (schema: Schema, path: string, value: unknown) => {
    for (const [name, property] of Object.entries(schema.properties ?? {})) {
      if (!property) continue
      const full = `${path}.${name}`
      lines.push(`### ${code(full)}`, "", typeBlock(property, name), "")
      describe(property, (value as Record<string, unknown> | undefined)?.[name], full)
      // Inline objects get a compact property table, not a heading for every leaf.
      if (!property.$ref && property.properties)
        lines.push(
          ...propertyTable(property, full, (value as Record<string, unknown> | undefined)?.[name])
        )
    }
  }
  const propertyTable = (schema: Schema, prefix = "", values?: unknown): string[] => {
    const entries = Object.entries(schema.properties ?? {}).filter(
      (entry): entry is [string, Schema] => entry[1] !== undefined
    )
    if (!entries.length) return []
    return [
      "| Property | Type | Default | Description |",
      "| --- | --- | --- | --- |",
      ...entries.map(([name, property]) => {
        const type = property.$ref
          ? `[${code(refName(property.$ref))}](#${anchor(refName(property.$ref))})`
          : code(schemaType(property))
        const value = (values as Record<string, unknown> | undefined)?.[name]
        return `| ${code(prefix ? `${prefix}.${name}` : name)} | ${type.replaceAll("|", String.raw`\|`).replaceAll("\n", " ")} | ${value === undefined ? "—" : cell(code(JSON.stringify(value)))} | ${cell(deref(property).description ?? "")} |`
      }),
      "",
    ]
  }
  for (const [name, schema] of Object.entries(root.properties ?? {})) {
    if (!schema || name === "$schema") continue
    lines.push(`## ${code(name)}`, "", typeBlock(schema, name), "")
    describe(schema, defaults[name], name)
    const resolved = deref(schema)
    if (resolved.properties) properties(resolved, name, defaults[name])
  }
  if (used.size) lines.push("## Shared types", "")
  for (const name of used) {
    const schema = definitions[name]!
    lines.push(`### ${code(name)} {#${anchor(name)}}`, "")
    if (schema.description) lines.push(prose(schema.description), "")
    lines.push(`\`\`\`ts\ntype ${name} = ${schemaType(schema)};\n\`\`\``, "")
    const related = links(schema)
    if (related) lines.push(`Types: ${related}`, "")
    lines.push(...propertyTable(schema))
  }
  lines.push("## Permission presets", "")
  for (const [name, preset] of Object.entries(permissionPresets)) {
    // Publish portable defaults, not paths from the machine generating the docs.
    const rules =
      name === "permissive"
        ? {
            ...preset.rules,
            write: {
              allow: [
                ".",
                ...Object.values(permissiveWritePaths({ env: {}, platform: "linux" })).flat(),
              ],
            },
          }
        : preset.rules
    lines.push(
      `### ${name}`,
      "",
      preset.description,
      "",
      `\`\`\`json\n${JSON.stringify(rules, undefined, 2)}\n\`\`\``,
      ""
    )
  }
  return lines.join("\n")
}
