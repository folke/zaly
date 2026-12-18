import type { JSONSchema } from "json-schema-to-typescript"
import type { McpToolDefinition } from "./client.ts"

const prettier = {
  bracketSpacing: false,
  printWidth: 120,
  semi: false,
  singleQuote: false,
  tabWidth: 2,
  trailingComma: "none",
  useTabs: false,
} as const

function clean(schema: JSONSchema): JSONSchema {
  const required = new Set(Array.isArray(schema.required) ? schema.required : [])
  for (const [key, prop] of Object.entries(schema.properties ?? {})) {
    if (required.has(key) || prop.default !== null) continue
    delete prop.default
    if (Array.isArray(prop.type)) {
      prop.type = prop.type.filter((t) => t !== "null")
      if (prop.type.length === 1) prop.type = prop.type[0]
    }
    for (const k of ["anyOf", "oneOf"] as const) {
      const alts = prop[k]?.filter((s) => s.type !== "null")
      if (!alts) continue
      if (alts.length === 1) {
        delete prop[k]
        Object.assign(prop, alts[0]) // unwrap: anyOf:[{type:string}] → type:string
      } else prop[k] = alts
    }
  }
  return schema
}

export async function inspectTool(name: string, def: McpToolDefinition): Promise<string> {
  const { compile } = await import("json-schema-to-typescript")

  const schema2ts = async (schema: JSONSchema, typeName: string) => {
    const ret = await compile({ ...schema, title: typeName }, typeName, {
      $refOptions: { resolve: { external: false } },
      bannerComment: "",
      style: prettier,
    })
    return ret
      .replace(/^\s*export /gm, "")
      .replace(/\/\*\*\s*\*/g, "/** ")
      .replace(/\s*\*\//g, " */")
  }

  const parts = def.name
    .split(/[^0-9a-zA-Z]+/)
    .filter(Boolean)
    .map((p) => p[0].toUpperCase() + p.slice(1))
  const inputType = [...parts, "Args"].join("")
  const outputType = [...parts, "Result"].join("")

  const inputSchema = {
    ...structuredClone(def.inputSchema),
    description: def.description,
  } as JSONSchema

  const outputSchema = def.outputSchema
    ? ({
        ...structuredClone(def.outputSchema),
      } as JSONSchema)
    : undefined

  const input = await schema2ts(clean(inputSchema), inputType)
  const output = outputSchema ? await schema2ts(outputSchema, outputType) : undefined

  return `
${input.trim()}${output ? `\n\n${output.trim()}` : ""}

const r = await ${name}({ /* args */ }) // → McpResult${output ? `<${outputType}>` : ""}
console.log(r) // Get back full result
${output ? `console.log(r.result) // Get back structured result only` : ""}
`.trim()
}
