import { mkdtemp, readFile, readdir, rm, stat, utimes, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "pathe"
import { expect, test } from "vitest"
import {
  referencePages,
  referenceRegions,
  schemaType,
  settingsReference,
  updateRegion,
  writeReferencePages,
} from "../src/docs.ts"

test("schema types describe enums, arrays, alternatives, and references", () => {
  expect(schemaType({ enum: ["a", "b"] })).toBe('"a" | "b"')
  expect(schemaType({ type: "array", items: { type: "string" } })).toBe("Array<string>")
  expect(schemaType({ anyOf: [{ type: "string" }, { type: "boolean" }] })).toBe("string | boolean")
  expect(schemaType({ $ref: "#/components/schemas/ResourceFilter" })).toBe("ResourceFilter")
  expect(schemaType({})).toBe("unknown")
  expect(schemaType({ anyOf: [{ const: "auto" }, { $ref: "#/definitions/Theme" }] })).toBe(
    '"auto" | Theme'
  )
})

test("settings include nested defaults, resolved resource filters, and permission rules", () => {
  const page = settingsReference()
  expect(page).toContain("### `compaction.threshold`")
  expect(page).toContain("**Default:** `0.95`")
  expect(page).toContain("enabled?: boolean")
  expect(page).toContain("### readonly")
  expect(page).toContain("### `permissions.write`")
  expect(page).not.toContain("### `permissions.write.allow`")
  expect(page).toContain("### `PathRules` {#type-pathrules}")
  expect(page).toContain("Record<string, ResourceFilter>")
  expect(page).not.toContain('"additionalProperties"')
  expect(page).not.toContain('"anyOf"')
  expect(page).not.toContain("bash(sudo:*)")
  expect(page).toContain("runtime-dependent")
  expect(page).toContain('"catppuccin-mocha"')
  expect(page).not.toContain("structure-")
})

test("settings keep groups compact and link shared types once", () => {
  const page = settingsReference()
  expect(page.match(/^### `PathRules`/gm)).toHaveLength(1)
  expect(page).toContain("[`PathRules`](#type-pathrules)")
  expect(page).toContain("| `allow` | `Array<string>`")
  expect(page).toContain('| `ui.footer.right` | `Array<string>` | `["model reasoning"]`')
  expect(page).toContain("ui?: {\n")
  expect(page).toContain("footer?: object;")
  expect(page).not.toContain("## `permissions.write.allow`")
  expect(page).not.toContain('"$ref"')
})

test("reference generation reads live CLI, action, keybinding, and tool definitions deterministically", async () => {
  const pages = await referencePages()
  expect(Object.keys(pages).toSorted()).toEqual([
    "cli.md",
    "commands.md",
    "keybindings.md",
    "plugin-api.md",
    "plugin-events.md",
    "settings.md",
    "tools.md",
  ])
  expect(pages["cli.md"]).toContain("`--permission`")
  expect(pages["cli.md"]).toContain("## zaly models")
  expect(pages["commands.md"]).toContain("## /login")
  expect(pages["commands.md"]).toContain("`--project`")
  expect(pages["keybindings.md"]).toContain("`input.submit`")
  expect(pages["keybindings.md"]).toContain("`enter`")
  expect(pages["keybindings.md"]).toContain("`esc` (normal, none)")
  expect(pages["keybindings.md"]).not.toContain("[object Object]")
  expect(pages["tools.md"]).toContain("## read")
  expect(pages["tools.md"]).toContain('"offset"')
  expect(pages["tools.md"]).toContain('"maximum"')
  expect(pages["plugin-api.md"]).toContain("### api.agent.send")
  expect(pages["plugin-api.md"]).toContain("### api.ui.themes.register")
  expect(pages["plugin-api.md"]).toContain(
    "**Returns:** A function that unregisters the tool and any associated widget early."
  )
  expect(pages["plugin-events.md"]).toContain("| `session:ready` | No | No |")
  expect(pages["plugin-events.md"]).toContain("| `session:compact-before` | Yes | Yes |")
  expect(pages["plugin-api.md"]).not.toMatch(/### .*\.#|PluginHost|constructor\(/)
  expect(pages["plugin-events.md"].match(/^## .+$/gm)).toEqual([
    "## agent",
    "## session",
    "## terminal",
  ])
  expect(await referencePages()).toEqual(pages)
}, 15_000)

test.each(["\n", "\r\n"])(
  "region replacement preserves all surrounding text and line endings (%j)",
  (newline) => {
    const before = `---${newline}title: Handwritten${newline}---${newline}  Intro  ${newline}<!-- keys:start -->${newline}old${newline}<!-- keys:end -->${newline}  More examples  `
    const expected = before.replace(
      `${newline}old${newline}`,
      `${newline}new${newline}table${newline}`
    )
    const updated = updateRegion(before, "keys", "new\ntable\n")
    expect(updated).toBe(expected)
    expect(updateRegion(updated, "keys", "new\ntable\n")).toBe(updated)
  }
)

test.each([
  "no markers",
  "<!-- keys:start -->",
  "<!-- keys:end -->\n<!-- keys:start -->",
  "<!-- keys:start -->\n<!-- other:end -->",
  "<!-- keys:start -->\n<!-- keys:start -->\n<!-- keys:end -->",
  "<!-- keys:start -->\n<!-- keys:end -->\n<!-- keys:end -->",
  "<!-- keys:start -->\n<!-- other:start -->\n<!-- other:end -->\n<!-- keys:end -->",
])("invalid or ambiguous markers fail without producing replacement content (%j)", (source) => {
  expect(() => updateRegion(source, "keys", "new")).toThrow()
})

const fixturePages = Object.fromEntries(
  Object.keys(referenceRegions).map((name) => [name, `Generated content for ${name}.`])
)

async function fixtures(dir: string) {
  const originals = Object.fromEntries(
    Object.entries(referenceRegions).map(([name, region]) => [
      name,
      `# ${name}\n\nHandwritten introduction.\n\n<!-- ${region}:start -->\nold\n<!-- ${region}:end -->\n\nHandwritten examples.\n`,
    ])
  )
  await Promise.all(
    Object.entries(originals).map(([name, content]) => writeFile(join(dir, name), content))
  )
  return originals
}

test("generation updates only marked regions and leaves unchanged files untouched", async () => {
  const dir = await mkdtemp(join(tmpdir(), "zaly-docs-"))
  try {
    const originals = await fixtures(dir)
    await writeFile(join(dir, "paths.md"), "Handwritten paths reference.\n")
    await writeReferencePages(dir, fixturePages)
    for (const [name, original] of Object.entries(originals)) {
      const path = join(dir, name)
      expect(await readFile(path, "utf8")).toBe(
        updateRegion(original, referenceRegions[name], fixturePages[name])
      )
    }
    await Promise.all(Object.keys(originals).map((name) => utimes(join(dir, name), 1, 1)))
    const before = await Promise.all(Object.keys(originals).map((name) => stat(join(dir, name))))
    await writeReferencePages(dir, fixturePages)
    const after = await Promise.all(Object.keys(originals).map((name) => stat(join(dir, name))))
    expect(after.map((entry) => entry.mtimeMs)).toEqual(before.map((entry) => entry.mtimeMs))
    expect(await readFile(join(dir, "paths.md"), "utf8")).toBe("Handwritten paths reference.\n")
    const files = await readdir(dir)
    expect(files.toSorted()).toEqual([...Object.keys(originals), "paths.md"].toSorted())
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test("one malformed page prevents writes to every reference page", async () => {
  const dir = await mkdtemp(join(tmpdir(), "zaly-docs-"))
  try {
    const originals = await fixtures(dir)
    originals["tools.md"] = "Handwritten content with no markers.\n"
    await writeFile(join(dir, "tools.md"), originals["tools.md"])
    await expect(writeReferencePages(dir, fixturePages)).rejects.toThrow("tools:start")
    for (const [name, original] of Object.entries(originals)) {
      expect(await readFile(join(dir, name), "utf8")).toBe(original)
    }
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test("missing pages are not silently scaffolded or overwritten", async () => {
  const dir = await mkdtemp(join(tmpdir(), "zaly-docs-"))
  try {
    await expect(writeReferencePages(dir, fixturePages)).rejects.toThrow()
    expect(await readdir(dir)).toEqual([])
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})
