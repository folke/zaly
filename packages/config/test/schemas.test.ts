import { shikiThemes } from "@zaly/tui"
import { expect, test, vi } from "vitest"
import configSchema from "../assets/schemas/config.schema.json" with { type: "json" }
import { resolvePermissions } from "../src/permissions.ts"
import { migrateConfig, validateConfig } from "../src/schemas/config.ts"
import { validateModels } from "../src/schemas/models.ts"
import { validateState } from "../src/schemas/state.ts"

test("config accepts partial settings and normalizes keymaps without mutating the input", () => {
  const input = { keymap: { one: "A", many: ["B", "ctrl- "] }, ui: { transparent: true } }
  expect(validateConfig(input)).toEqual({
    keymap: { one: "shift-a", many: ["shift-b", "ctrl-space"] },
    ui: { transparent: true },
  })
  expect(input.keymap.one).toBe("A")
  expect(input.keymap.many).toEqual(["B", "ctrl- "])
  expect(validateConfig({})).toEqual({ keymap: {} })
})

test("config reads legacy plugins and resource hashes without granting project trust", () => {
  const resources = { project: { configHash: "legacy-revision", include: ["commands"] } }
  expect(validateConfig({ plugins: ["npm:example"], resources })).toEqual({
    keymap: {},
    packs: ["npm:example"],
    resources: { project: { commands: ["**"], plugins: [], skills: [], themes: [] } },
  })
  expect(validateConfig({ packs: [], plugins: ["npm:example"] }).packs).toEqual([])
  expect(() => validateConfig({ plugins: [false] })).toThrow(/Invalid config/)
})

test("config validates MCP server definitions without making transport settings optional", () => {
  const mcp = {
    local: {
      args: ["--stdio"],
      command: "docs-mcp",
      type: "stdio",
    },
    remote: {
      headers: { Authorization: `Bearer \${TOKEN}` },
      type: "http",
      url: "https://example.com/mcp",
    },
  }
  const resources = {
    ".": {
      mcp: { servers: ["local"], tools: ["local.get_*", "!local.get_private"] },
    },
  }
  expect(validateConfig({ mcp, resources })).toMatchObject({ mcp, resources })
  expect(validateConfig({}).mcp).toBeUndefined()
  expect(() => validateConfig({ mcp: { local: { type: "stdio" } } })).toThrow()
  expect(() => validateConfig({ mcp: { remote: { type: "http", command: "docs-mcp" } } })).toThrow()
})

test("config validates and combines MCP action rules across scopes", () => {
  const user = {
    mcp: { tools: { allow: ["home_assistant.ha_get_*"], deny: ["home_assistant.ha_restart"] } },
  }
  const project = { mcp: { tools: { allow: ["home_assistant.ha_get_state"], deny: [] } } }
  expect(validateConfig({ permissions: user }).permissions).toEqual(user)
  expect(resolvePermissions({ ...project, preset: "permissive" }, project, user).mcp).toEqual({
    tools: {
      allow: ["home_assistant.ha_get_state", "home_assistant.ha_get_*"],
      deny: ["home_assistant.ha_restart"],
    },
  })
  expect(() => validateConfig({ permissions: { mcp: { tools: { ask: ["*"] } } } })).toThrow()
})

test("config accepts independently configurable background and blocking compaction", () => {
  const compaction = { backgroundEnabled: false, backgroundThreshold: 0.85, threshold: 0.95 }
  expect(validateConfig({ compaction }).compaction).toEqual(compaction)
})

test("config preserves nested partials and plugin-defined tool names", () => {
  const input = {
    ui: { views: { preview: { tool: { "plugin-tool": "compact" } } } },
    skills: {},
    resources: { plugin: {} },
  }
  expect(validateConfig(input)).toEqual({ ...input, keymap: {} })
})

test("config accepts a plugin-defined search provider name", () => {
  const search = { provider: "plugin-search" }
  expect(validateConfig({ search }).search).toEqual(search)
})

test("config accepts exactly auto and the current bundled Shiki themes", async () => {
  const themes = await shikiThemes()
  expect(configSchema.definitions.ShikiTheme.enum.toSorted()).toEqual(
    themes.map(({ id }) => id).toSorted()
  )
  expect(validateConfig({ ui: { shiki: "auto" } }).ui?.shiki).toBe("auto")
  for (const { id } of themes) {
    expect(validateConfig({ ui: { shiki: id } }).ui?.shiki).toBe(id)
  }
})

test.each([
  { unknown: true },
  { search: { provider: 42 } },
  { ui: { unknown: true } },
  { ui: { shiki: "not-a-theme" } },
  { keymap: { action: [42] } },
  { resources: { plugin: { include: [false] } } },
  { compaction: { threshold: "high" } },
  { compaction: { backgroundThreshold: "high" } },
  { compaction: { backgroundEnabled: "yes" } },
])("config rejects malformed or unknown settings: %j", (input) => {
  expect(() => validateConfig(input)).toThrow(/Invalid config/)
})

test("models accept provider overrides, partial metadata, and pricing tiers", () => {
  const input = {
    local: {
      api: "custom-adapter",
      headers: { Authorization: "token" },
      models: [
        {
          id: "test",
          input: ["text", "image"],
          cost: { input: 1, output: 2, context_over_200k: { input: 3, output: 4 } },
        },
      ],
      quirks: { maxTokensField: "none", reasoningLevels: ["high", "max"] },
      replaceModels: true,
    },
  }
  expect(validateModels(input)).toBe(input)
  expect(validateModels({ local: {} })).toEqual({ local: {} })
})

test.each([
  { local: { models: [{}] } },
  { local: { models: [{ id: "test", unknown: true }] } },
  { local: { models: [{ id: "test", input: ["smell"] }] } },
  { local: { models: [{ id: "test", cost: { input: 1 } }] } },
  { local: { models: [{ id: "test", cost: { input: 1, output: 2, context_over_200k: {} } }] } },
  { local: { quirks: { maxTokensField: "invalid" } } },
  { local: { oauth: {} } },
  { local: { apiKey: () => "token" } },
  { local: { models: () => [] } },
  { local: { headers: { Authorization: 42 } } },
])("models reject malformed overrides and runtime-only options: %j", (input) => {
  expect(() => validateModels(input)).toThrow(/Invalid models/)
})

test("state validation is strict, optional, and does not modify values", () => {
  const input = { inputHistory: ["hello"], lastModel: "local/test" }
  expect(validateState(input)).toBe(input)
  expect(validateState({})).toEqual({})
  expect(() => validateState({ lastModel: 1 })).toThrow(/lastModel/)
  expect(() => validateState({ inputHistory: [false] })).toThrow(/inputHistory/)
  expect(() => validateState({ unknown: true })).toThrow(/unknown/)
})

test("config validates permission path lists and rejects the legacy grammar", () => {
  const permissions = {
    read: { allow: ["."], deny: ["~/.ssh", ".env"] },
    write: { allow: ["src/"] },
  }
  expect(validateConfig({ permissions }).permissions).toEqual(permissions)
  expect(() => validateConfig({ permissions: { preset: "invalid" } })).toThrow(
    /permissions\/preset/
  )
  expect(() => validateConfig({ permissions: { deny: ["read(/docs)"] } })).toThrow(
    /permissions\/deny/
  )
  expect(() => validateConfig({ permissions: { read: { deny: [42] } } })).toThrow(
    /permissions\/read\/deny\/0/
  )
})

test("migrates only category-prefixed resource rules, with exclusions last", () => {
  const resources = {
    ".": {
      enabled: true,
      include: ["skills/**", "commands/*.md", "plugins", "**", "{skills,themes}/**"],
      exclude: ["skills/private/**", "commands/delete.md", "themes"],
    },
  }
  expect(validateConfig({ resources }).resources).toEqual({
    ".": {
      enabled: true,
      skills: ["**", "!private/**"],
      commands: ["*.md", "!delete.md"],
      plugins: ["**"],
      themes: [],
    },
  })
})

test("migrates exclusion-only rules and empty lists without changing default-off selections", () => {
  expect(
    validateConfig({
      resources: {
        ".": { exclude: ["plugins/hello.ts", "skills/private/**"] },
        "/repo/.zaly": { enabled: true, exclude: ["skills/private/**"] },
        "npm:pack": { include: [] },
      },
    }).resources
  ).toEqual({
    ".": { plugins: ["!hello.ts"], skills: ["!private/**"] },
    "/repo/.zaly": { enabled: true },
    "npm:pack": { plugins: [], skills: [], commands: [], themes: [] },
  })
})

test("resource migration is idempotent and leaves new categories intact", () => {
  const first = validateConfig({
    resources: {
      ".": {
        include: ["commands/**"],
        commands: ["review.md"],
        mcp: { servers: ["ha"], tools: ["ha.get_*", "!ha.get_private"] },
      },
    },
  })
  expect(first.resources?.["."]?.commands).toEqual(["review.md"])
  expect(validateConfig(structuredClone(first))).toEqual(first)
})

test("omits redundant empty categories from loose project resource entries", () => {
  expect(
    validateConfig({
      resources: {
        "/repo/.zaly": { enabled: true, commands: [], plugins: [], skills: [], themes: [] },
        ".": { plugins: [] },
        "npm:pack": { plugins: [] },
      },
    }).resources
  ).toEqual({
    "/repo/.zaly": { enabled: true },
    ".": { plugins: [] },
    "npm:pack": { plugins: [] },
  })
})

test("strict migrates to readonly once without losing explicit permission rules", () => {
  const warn = vi.spyOn(console, "warn").mockImplementation(() => {})
  const input = {
    permissions: {
      preset: "strict",
      read: { deny: ["~/.ssh"] },
      write: { deny: ["private"] },
      network: { deny: ["example.com"] },
    },
  }
  try {
    const result = validateConfig(input)
    expect(result.permissions).toEqual({
      preset: "readonly",
      read: { deny: ["~/.ssh"] },
      write: { deny: ["private"] },
      network: { deny: ["example.com"] },
    })
    expect(input.permissions.preset).toBe("readonly")
    expect(warn).toHaveBeenCalledTimes(1)
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('migrated to "readonly"'))
    expect(warn).toHaveBeenCalledWith(expect.stringContaining("Reads are now allowed"))
    migrateConfig(input)
    validateConfig(input)
    expect(warn).toHaveBeenCalledTimes(1)
  } finally {
    warn.mockRestore()
  }
})
