import { shikiThemes } from "@zaly/tui/shiki"
import { expect, test, vi } from "vitest"
import configSchema from "../assets/schemas/config.schema.json" with { type: "json" }
import { resolvePermissions } from "../src/permissions.ts"
import { migrateConfig, validateConfig } from "../src/schemas/config.ts"
import configValidator from "../src/schemas/gen/config.ts"
import modelsValidator from "../src/schemas/gen/models.ts"
import stateValidator from "../src/schemas/gen/state.ts"
import { validateModels } from "../src/schemas/models.ts"
import { validateState } from "../src/schemas/state.ts"

test("config accepts Vim options independently and rejects invalid types", () => {
  expect(validateConfig({ vim: { enabled: true } }).vim).toEqual({ enabled: true })
  expect(validateConfig({ vim: { opt: { clipboard: "unnamedplus", wrap: false } } }).vim).toEqual({
    opt: { clipboard: "unnamedplus", wrap: false },
  })
  expect(() => validateConfig({ vim: { enabled: "yes" } })).toThrow(/vim.enabled/)
  expect(() => validateConfig({ vim: { opt: { clipboard: true } } })).toThrow(/vim.opt.clipboard/)
})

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

test("keymap specifications keep Vim notation and empty mode overrides without an extra wrapper", () => {
  const input = {
    keymap: {
      "select.next": { keys: ["C-n", "Down"], normal: ["j", "<Down>"], insert: ["<C-n>"] },
      "app.help": { normal: ["<leader>h"] },
      disabled: { normal: [] },
    },
  }
  expect(validateConfig(input).keymap).toEqual({
    "select.next": { keys: ["ctrl-n", "down"], normal: ["j", "<Down>"], insert: ["<C-n>"] },
    "app.help": { normal: ["<leader>h"] },
    disabled: { normal: [] },
  })
  expect(input.keymap["select.next"].keys).toEqual(["C-n", "Down"])
  expect(() => validateConfig({ keymap: { bad: { normal: [42] } } })).toThrow()
})

test("state preserves structured reference history alongside plain prompts", () => {
  const history = [
    "plain @not-a-reference",
    {
      value: "Read @file with spaces.md",
      fragment: {
        lines: [
          [
            { type: "text", text: "Read " },
            {
              type: "object",
              id: 0,
              data: {
                type: "custom",
                kind: "file-ref",
                text: "@file with spaces.md",
                data: { path: "/tmp/file with spaces.md" },
              },
            },
          ],
        ],
      },
    },
  ]
  expect(validateState({ inputHistory: history }).inputHistory).toEqual(history)
})

test("state preserves cached attachment history without inline bytes", () => {
  const entry = {
    value: "[Image #1]",
    fragment: {
      lines: [
        [
          {
            type: "object",
            id: 1,
            data: {
              type: "image",
              format: "png",
              path: "/state/input-attachments/hash/clipboard.png",
            },
          },
        ],
      ],
    },
  }
  expect(validateState({ inputHistory: [entry] }).inputHistory).toEqual([entry])
  const withBytes = {
    ...entry,
    fragment: {
      lines: [
        [
          {
            type: "object",
            id: 1,
            data: { type: "image", format: "png", path: "clipboard.png", data: [1, 2, 3] },
          },
        ],
      ],
    },
  }
  expect(() => validateState({ inputHistory: [withBytes] })).toThrow()
})

test("config reads legacy plugins and resource hashes without granting project trust", () => {
  const resources = { project: { configHash: "legacy-revision", include: ["commands"] } }
  expect(validateConfig({ plugins: ["npm:example"], resources })).toEqual({
    keymap: {},
    packs: ["npm:example"],
    resources: { project: { commands: ["**"], plugins: [], skills: [], themes: [] } },
  })
  expect(validateConfig({ packs: [], plugins: ["npm:example"] }).packs).toEqual([])
  expect(() => validateConfig({ plugins: [false] })).toThrow(/config validation error/)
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
  const unknown = { permissions: { mcp: { tools: { ask: ["*"] } } } }
  expect(validateConfig(unknown).permissions).toEqual(unknown.permissions)
  expect(configValidator.validate(unknown)).toMatchObject({
    warnings: [{ severity: "warning", params: { additionalProperty: "ask" } }],
  })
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
  { ui: { unknown: true } },
  { resources: { plugin: { include: [false] } } },
])("config preserves unknown settings with warnings: %j", (input) => {
  expect(validateConfig(input)).toMatchObject(input)
  expect(configValidator.validate(input)).toMatchObject({
    result: input,
    warnings: [{ keyword: "additionalProperties", severity: "warning" }],
  })
})

test.each([
  { search: { provider: 42 } },
  { ui: { shiki: "not-a-theme" } },
  { keymap: { action: [42] } },
  { compaction: { threshold: "high" } },
  { compaction: { backgroundThreshold: "high" } },
  { compaction: { backgroundEnabled: "yes" } },
])("config rejects malformed settings: %j", (input) => {
  expect(() => validateConfig(input)).toThrow(/config validation error/)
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

test.each([{ local: { models: [{ id: "test", unknown: true }] } }, { local: { oauth: {} } }])(
  "models reject unknown options while exposing structured warnings: %j",
  (input) => {
    expect(() => validateModels(input)).toThrow(/models validation warning/)
    expect(modelsValidator.validate(input)).toMatchObject({
      result: input,
      warnings: [{ keyword: "additionalProperties", severity: "warning" }],
    })
  }
)

test.each([
  { local: { models: [{}] } },
  { local: { models: [{ id: "test", input: ["smell"] }] } },
  { local: { models: [{ id: "test", cost: { input: 1 } }] } },
  { local: { models: [{ id: "test", cost: { input: 1, output: 2, context_over_200k: {} } }] } },
  { local: { quirks: { maxTokensField: "invalid" } } },
  { local: { apiKey: () => "token" } },
  { local: { models: () => [] } },
  { local: { headers: { Authorization: 42 } } },
])("models reject malformed overrides and runtime-only options: %j", (input) => {
  expect(() => validateModels(input)).toThrow(/models validation error/)
})

test("state validation is strict, optional, and does not modify values", () => {
  const input = { inputHistory: ["hello"], lastModel: "local/test" }
  expect(validateState(input)).toBe(input)
  expect(validateState({})).toEqual({})
  expect(() => validateState({ lastModel: 1 })).toThrow(/lastModel/)
  expect(() => validateState({ inputHistory: [false] })).toThrow(/inputHistory/)
  const unknown = { unknown: true }
  expect(() => validateState(unknown)).toThrow(/state validation warning/)
  expect(stateValidator.validate(unknown)).toMatchObject({
    result: unknown,
    warnings: [{ severity: "warning", params: { additionalProperty: "unknown" } }],
  })
})

test("config validates permission path lists and warns on unknown legacy keys", () => {
  const permissions = {
    read: { allow: ["."], deny: ["~/.ssh", ".env"] },
    write: { allow: ["src/"] },
  }
  expect(validateConfig({ permissions }).permissions).toEqual(permissions)
  expect(() => validateConfig({ permissions: { preset: "invalid" } })).toThrow(
    /config\.permissions\.preset/
  )
  const legacy = { permissions: { deny: ["read(/docs)"] } }
  expect(validateConfig(legacy).permissions).toEqual(legacy.permissions)
  expect(configValidator.validate(legacy)).toMatchObject({
    warnings: [{ severity: "warning", params: { additionalProperty: "deny" } }],
  })
  expect(() => validateConfig({ permissions: { read: { deny: [42] } } })).toThrow(
    /config\.permissions\.read\.deny\.0/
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

test("Vim extras and opt validate as independent partial settings", () => {
  expect(
    validateConfig({
      vim: {
        extras: false,
        opt: { initialmode: "normal", clipboard: "", wrap: true, linebreak: false },
      },
    }).vim
  ).toEqual({
    extras: false,
    opt: { initialmode: "normal", clipboard: "", wrap: true, linebreak: false },
  })
  for (const opt of [
    { clipboard: "+" },
    { initialmode: "visual" },
    { wrap: "word" },
    { linebreak: 1 },
  ])
    expect(() => validateConfig({ vim: { opt } })).toThrow()
  expect(() => validateConfig({ vim: { extras: "yes" } })).toThrow()
})

test("numeric Vim option constraints are checked even when Vim is disabled", () => {
  expect(() => validateConfig({ vim: { enabled: false, opt: { shiftwidth: -1 } } })).toThrow(
    "Invalid Vim shiftwidth"
  )
  expect(() => validateConfig({ vim: { opt: { tabwidth: 0 } } })).toThrow("Invalid Vim tabwidth")
  expect(() => validateConfig({ vim: { opt: { timeoutlen: -1 } } })).toThrow(
    "Invalid Vim timeoutlen"
  )
})

test("Vim leader notation is validated while loading config", () => {
  expect(validateConfig({ vim: { opt: { leader: "<Space>" } } }).vim?.opt?.leader).toBe("<Space>")
  expect(() => validateConfig({ vim: { opt: { leader: "<" } } })).toThrow(
    "Unclosed Vim key notation"
  )
})
