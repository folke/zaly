import { execFileSync } from "node:child_process"
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { fileURLToPath, pathToFileURL } from "node:url"
import { join } from "pathe"
import { expect, test } from "vitest"
import { bunExecutable } from "./helpers/runtimes.ts"

const generator = new URL("../src/schemas.ts", import.meta.url).href

function installSharedValidator(root: string) {
  const dir = join(root, "node_modules/@zaly/shared")
  mkdirSync(dir, { recursive: true })
  writeFileSync(
    join(dir, "package.json"),
    JSON.stringify({ type: "module", exports: { "./ajv": "./ajv.mjs" } })
  )
  execFileSync(bunExecutable(), [
    "build",
    fileURLToPath(new URL("../../shared/src/ajv.ts", import.meta.url)),
    "--target=node",
    "--outfile",
    join(dir, "ajv.mjs"),
  ])
}

test("native type sources preserve JSDoc, optional fields, and literal unions", async () => {
  const root = mkdtempSync(join(tmpdir(), "zaly-native-schema-"))
  try {
    mkdirSync(join(root, "src/schemas/tpl"), { recursive: true })
    installSharedValidator(root)
    writeFileSync(join(root, "package.json"), '{"type":"module"}')
    writeFileSync(
      join(root, "tsconfig.json"),
      JSON.stringify({ compilerOptions: { strict: true, types: [] } })
    )
    writeFileSync(
      join(root, "input.ts"),
      `export type Input = {
      /** Display name. @minLength 2 */
      name: string
      mode?: "dark" | "light"
    }`
    )
    writeFileSync(
      join(root, "src/schemas/tpl/input.ts"),
      `export const source = { path: "input.ts", type: "Input" }`
    )
    const generate = () =>
      execFileSync(bunExecutable(), [
        "--eval",
        `import { generateSchemas } from ${JSON.stringify(generator)}; await generateSchemas(${JSON.stringify(root)})`,
      ])
    generate()
    const path = join(root, "assets/schemas/input.schema.json")
    const json = readFileSync(path, "utf8")
    const schema = JSON.parse(json)
    expect(schema.properties.name.description).toBe("Display name.")
    expect(schema.properties.name.minLength).toBe(2)
    expect(schema.required).toEqual(["name"])
    expect(schema.properties.mode.enum).toEqual(["dark", "light"])
    const output = join(root, "src/schemas/gen/input.ts")
    const code = readFileSync(output, "utf8")
    expect(code).toContain('import type { Input } from "../../../input.ts"')
    expect(code).toContain("const validate: Validator<Input>")
    const { default: validate } = await import(pathToFileURL(output).href)
    expect(validate({ name: "ok" })).toEqual({ name: "ok" })
    expect(validate.is({ name: "ok" })).toBe(true)
    expect(validate.is({ name: "a" })).toBe(false)
    expect(validate.is({ name: "ok", mode: "unknown" })).toBe(false)
    expect(() => validate.assert({ name: "ok" })).not.toThrow()
    expect(() => validate.assert({ name: "a" })).toThrow(/name/)
    const extra = { name: "ok", extra: true }
    expect(validate.is(extra)).toBe(false)
    expect(() => validate.assert(extra)).toThrow(/input validation warning/)
    expect(validate.validate(extra)).toMatchObject({
      result: extra,
      warnings: [
        {
          keyword: "additionalProperties",
          severity: "warning",
          params: { additionalProperty: "extra" },
        },
      ],
    })
    expect(() => validate(extra)).toThrow(/input validation warning/)
    expect(validate.validate({ name: "ok" })).toEqual({ result: { name: "ok" } })
    expect(validate.validate({ name: "a" })).toMatchObject({
      errors: [{ keyword: "minLength", severity: "error" }],
    })
    generate()
    expect(readFileSync(path, "utf8")).toBe(json)
    const input = join(root, "input.ts")
    writeFileSync(
      input,
      readFileSync(input, "utf8").replace("name: string", "name: string\n      count: number")
    )
    generate()
    const updated = JSON.parse(readFileSync(path, "utf8"))
    expect(updated.properties.count.type).toBe("number")
    expect(updated.required).toContain("count")
  } finally {
    rmSync(root, { force: true, recursive: true })
  }
}, 20_000)

test("standalone generation bundles helpers, retains diagnostics, and is deterministic", async () => {
  const root = mkdtempSync(join(tmpdir(), "zaly-schema-"))
  try {
    mkdirSync(join(root, "src/schemas/tpl"), { recursive: true })
    installSharedValidator(root)
    writeFileSync(join(root, "package.json"), '{"type":"module"}')
    const schema = {
      $defs: {
        Item: {
          additionalProperties: false,
          properties: { id: { type: "number" } },
          required: ["id"],
          type: "object",
        },
      },
      additionalProperties: false,
      properties: {
        color: { pattern: "^#[0-9a-f]{6}$", type: "string" },
        items: { items: { $ref: "#/$defs/Item" }, type: "array", uniqueItems: true },
        label: { minLength: 2, type: "string" },
      },
      required: ["color", "items", "label"],
      type: "object",
    }
    writeFileSync(
      join(root, "src/schemas/tpl/example.ts"),
      `export const schema = ${JSON.stringify(schema)}`
    )
    const generate = () =>
      execFileSync(bunExecutable(), [
        "--eval",
        `import { generateSchemas } from ${JSON.stringify(generator)}; await generateSchemas(${JSON.stringify(root)})`,
      ])
    generate()
    const output = join(root, "src/schemas/gen/example.ts")
    const code = readFileSync(output, "utf8")
    expect(code).toContain("const validate: Validator<unknown>")
    const { default: validate } = await import(pathToFileURL(output).href)
    const check = validate.is
    expect(check({ color: "#123abc", items: [{ id: 1 }], label: "ok" })).toBe(true)
    expect(check({ color: "#123abc", items: [{ id: 1 }], label: "😀" })).toBe(false)
    expect(() => validate({ color: "#123abc", items: [{ id: 1 }], label: "😀" })).toThrow(/label/)
    expect(check({ color: "#123abc", items: [{ id: 1 }, { id: 1 }], label: "ok" })).toBe(false)
    expect(() =>
      validate({ color: "#123abc", items: [{ id: 1 }, { id: 1 }], label: "ok" })
    ).toThrow(/duplicate/)
    expect(code).toContain('import { validator } from "@zaly/shared/ajv"')
    expect(code).not.toMatch(/from ["']ajv(?:\/|["'])/)
    execFileSync(
      "node",
      [
        "--input-type=module",
        "--eval",
        `import validate from ${JSON.stringify(pathToFileURL(output).href)}; if (!validate.is({color: "#123abc", items: [{id: 1}], label: "ok"})) throw new Error("Standalone validation failed")`,
      ],
      { cwd: root }
    )
    expect(code).not.toMatch(/new Function\b/)
    expect(
      JSON.parse(readFileSync(join(root, "assets/schemas/example.schema.json"), "utf8"))
    ).toEqual({ ...schema, properties: { ...schema.properties, $schema: { type: "string" } } })
    const data = { color: "#123abc", items: [{ id: 1 }], label: "ok" }
    expect(validate({ ...data, $schema: "https://zaly.dev/schemas/example.schema.json" })).toEqual(
      data
    )
    expect(check({ ...data, $schema: 42 })).toBe(false)
    generate()
    expect(readFileSync(output, "utf8")).toBe(code)
  } finally {
    rmSync(root, { force: true, recursive: true })
  }
})
