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

export async function inspectTool(name: string, def: McpToolDefinition): Promise<string> {
  const { compile } = await import("json-schema-to-typescript")

  const parts = def.name
    .split(/[^0-9a-zA-Z]+/)
    .filter(Boolean)
    .map((p) => p[0].toUpperCase() + p.slice(1))
  const inputType = [...parts, "Args"].join("")
  const outputType = [...parts, "Result"].join("")

  const inputSchema = {
    ...structuredClone(def.inputSchema),
    description: def.description,
    title: inputType,
  } as JSONSchema

  const outputSchema = def.outputSchema
    ? ({
        ...structuredClone(def.outputSchema),
        title: outputType,
      } as JSONSchema)
    : undefined

  const input = await compile(inputSchema, name, {
    bannerComment: "",
    style: prettier,
  })

  const output = outputSchema
    ? await compile(outputSchema, name, {
        bannerComment: "",
        style: prettier,
      })
    : undefined
  const [server, method] = name.split(".")
  const declaration = method
    ? `declare const ${server}: { ${method}(args: ${inputType}): Promise<McpResult> }`
    : `declare function ${name}(args: ${inputType}): Promise<McpResult>`
  return `
${input.trim()}

${output?.trim() ?? ""}

type Block = CallToolResult["content"][number]
type Resource = Extract<Block, { type: "resource" | "resource_link" }> & { server: string }
type Part = Exclude<Block, { type: "resource" | "resource_link" }> | Resource

export type McpResult = {
  result?: ${output ? outputType : "never"}
  content: Part[]
  text?: string[]
  images?: Extract<Block, { type: "image" }>[]
  audio?: Extract<Block, { type: "audio" }>[]
  resources?: Resource[]
}

${declaration}
`.trim()
}
