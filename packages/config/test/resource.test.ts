import type { Config, ConfigScope } from "../src/types.ts"

import { homePath, normPath } from "@zaly/shared"
import { Logger } from "@zaly/shared/logger"
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { dirname, join } from "pathe"
import { afterEach, describe, expect, test, vi } from "vitest"
import { ConfigManager } from "../src/config.ts"
import { ConfigFile } from "../src/file.ts"
import { ResourceManager } from "../src/resource/manager.ts"
import { ResourceMatcher, ResourcePack } from "../src/resource/resource.ts"

let dirs: string[] = []
afterEach(() => {
  for (const dir of dirs) rmSync(dir, { force: true, recursive: true })
  dirs = []
})

function tmp() {
  const dir = mkdtempSync(join(tmpdir(), "zaly-config-resource-"))
  dirs.push(dir)
  return dir
}

function touch(path: string) {
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(path, "x")
}

function config(dir: string, scope: ConfigScope, settings: Config = {}) {
  const set = vi.fn(async (path: string[], value: unknown) => {
    let target = settings as Record<string, unknown>
    for (const key of path.slice(0, -1)) {
      target[key] ??= {}
      target = target[key] as Record<string, unknown>
    }
    target[path.at(-1)!] = value
  })
  return {
    $: settings,
    $set: set,
    dir,
    paths: { data: join(dir, ".data") },
    scope,
    set,
  } as unknown as ConfigFile & { $set: typeof set }
}

describe("ResourceMatcher", () => {
  test.each([
    [["brainstorming"], "brainstorming/SKILL.md", true],
    [["!brainstorming"], "brainstorming/SKILL.md", false],
    [["brainstorming/**"], "brainstorming/SKILL.md", true],
    [["foo"], "foo/index.ts", true],
    [["!foo"], "foo/index.ts", false],
    [["!experimental"], "experimental/nested/demo/SKILL.md", false],
    [["**", "!experimental", "experimental/review"], "experimental/review/SKILL.md", true],
    [["brainstorming"], "brainstorming-other/SKILL.md", false],
  ] as const)("matches file or parent folders: %j against %s", (rules, path, expected) => {
    expect(new ResourceMatcher(rules).match(path)).toBe(expected)
  })

  test("ordered rules support exclusion and later re-inclusion", () => {
    const matcher = new ResourceMatcher(["**", "!disabled/**", "disabled/review/**"])
    expect(matcher.match("demo/SKILL.md")).toBe(true)
    expect(matcher.match("disabled/other/SKILL.md")).toBe(false)
    expect(matcher.match("disabled/review/SKILL.md")).toBe(true)
  })
  test("omitted, empty, positive-first and negative-first lists have explicit defaults", () => {
    expect(new ResourceMatcher().match("anything")).toBe(true)
    expect(new ResourceMatcher(undefined, { default: false }).match("anything")).toBe(false)
    expect(new ResourceMatcher([]).match("anything")).toBe(false)
    expect(new ResourceMatcher(["allowed/**"]).match("other")).toBe(false)
    expect(new ResourceMatcher(["!private/**"]).match("other")).toBe(true)
    expect(new ResourceMatcher(["!private/**"]).match("private/key")).toBe(false)
  })
})

describe("ResourcePack", () => {
  test("discovers resources lazily, caches results, and refreshes state", async () => {
    const dir = tmp()
    touch(join(dir, "skills/demo/SKILL.md"))
    touch(join(dir, "commands/run.md"))
    touch(join(dir, "plugins/index.ts"))
    touch(join(dir, "themes/moon.json"))
    const pack = new ResourcePack(dir, config(dir, "user"), "user")

    expect(pack.id).toBe(".")
    expect(pack.scope).toBe("user")
    expect(pack.enabled).toBe(true)
    expect(pack.isPlugin()).toBe(false)
    await expect(pack.exists()).resolves.toBe(true)
    await expect(pack.skills()).resolves.toEqual([join(dir, "skills/demo/SKILL.md")])
    await expect(pack.commands()).resolves.toEqual([join(dir, "commands/run.md")])
    await expect(pack.plugins()).resolves.toEqual([join(dir, "plugins/index.ts")])
    await expect(pack.themes()).resolves.toEqual([join(dir, "themes/moon.json")])

    touch(join(dir, "commands/second.md"))
    await expect(pack.commands()).resolves.toEqual([join(dir, "commands/run.md")])
    pack.refresh()
    const commands = await pack.commands()
    expect(commands.toSorted()).toEqual([
      join(dir, "commands/run.md"),
      join(dir, "commands/second.md"),
    ])
  })

  test("discovers explicit ESM plugins as files and directory entry points", async () => {
    const dir = tmp()
    const entries = ["esm.mjs", "esm.mts", "js/index.mjs", "ts/index.mts"]
    for (const entry of [...entries, "ts/helper.mts"]) touch(join(dir, "plugins", entry))
    const pack = new ResourcePack(dir, config(dir, "user"), "user")
    const plugins = await pack.plugins()
    expect(plugins.toSorted()).toEqual(
      entries.map((entry) => join(dir, "plugins", entry)).toSorted()
    )
  })

  test("applies filters, disabled resource types, plugin ids, and all() visibility", async () => {
    const root = tmp()
    const dir = join(root, "plugin")
    touch(join(dir, "skills/enabled/SKILL.md"))
    touch(join(dir, "skills/disabled/SKILL.md"))
    touch(join(dir, "commands/run.md"))
    const cfg = config(root, "user", {
      resources: {
        "npm:@scope/demo": {
          skills: ["**", "!disabled/**"],
          commands: [],
          plugins: [],
          themes: [],
        },
      },
    })
    const pack = new ResourcePack(
      {
        dir,
        name: "@scope/demo",
        scope: "user",
        store: join(root, "packs/npm"),
        type: "npm",
        uri: "npm:@scope/demo",
      },
      cfg,
      "user",
      { disabled: ["commands"] }
    )

    expect(pack.id).toBe("npm:@scope/demo")
    expect(pack.plugin?.type).toBe("npm")
    expect(pack.isPlugin()).toBe(true)
    await expect(pack.commands()).resolves.toEqual([])
    await expect(pack.skills()).resolves.toEqual([join(dir, "skills/enabled/SKILL.md")])
    await expect(pack.all("skills")).resolves.toEqual(
      new Map([
        [join(dir, "skills/disabled/SKILL.md"), false],
        [join(dir, "skills/enabled/SKILL.md"), true],
      ])
    )

    await pack.updateFilter({ enabled: false })
    expect(cfg.$set).toHaveBeenCalledWith(["resources", "npm:@scope/demo"], { enabled: false })
    expect(pack.enabled).toBe(false)
    await expect(pack.skills()).resolves.toEqual([])
    await expect(new ResourcePack(pack.plugin!, cfg, "user").skills()).resolves.toEqual([])
  })

  test("missing pack directories return no resources", async () => {
    const dir = join(tmp(), "missing")
    const pack = new ResourcePack(dir, config(tmp(), "user"), "project")
    await expect(pack.exists()).resolves.toBe(false)
    await expect(pack.skills()).resolves.toEqual([])
  })
})

test("config loading does not fall back to defaults for invalid permission rules", async () => {
  const dir = tmp()
  writeFileSync(join(dir, "config.json"), JSON.stringify({ permissions: { read: { deny: [42] } } }))
  await expect(ConfigFile.load(dir, "user", new Logger())).rejects.toThrow(
    /config\.permissions\.read\.deny\.0/
  )
})

test("permissions retain raw paths and combine lists across layers", async () => {
  const dir = tmp()
  const project = normPath(dir, "repo", "project")
  const cwd = normPath(project, "src")
  const user = normPath(dir, "user")
  mkdirSync(join(dir, "repo", ".git"), { recursive: true })
  mkdirSync(cwd, { recursive: true })
  mkdirSync(join(project, ".zaly"))
  const previous = { ZALY_CONFIG: process.env.ZALY_CONFIG, ZALY_STATE: process.env.ZALY_STATE }
  process.env.ZALY_CONFIG = user
  process.env.ZALY_STATE = join(dir, "state")
  try {
    const manager = await ConfigManager.load({ cwd, logger: new Logger() })
    await manager.update({
      permissions: {
        network: { deny: ["blocked.example.com"] },
        preset: "readonly",
        read: { deny: [".env"] },
        write: { allow: ["docs"], deny: ["private"] },
      },
    })
    expect(manager.$.permissions.write?.allow).toEqual(["docs"])
    await manager.user.set(["resources", homePath(manager.project.dir)], { enabled: true })
    await manager.update(
      {
        permissions: {
          network: { allow: ["blocked.example.com"], deny: ["other.example.com"] },
          preset: "readonly",
          write: { allow: ["docs", "../shared", normPath(user, "docs")], deny: ["generated"] },
        },
      },
      "project"
    )
    expect(manager.paths.root).toBe(normPath(dir, "repo"))
    expect(manager.project.dir).toBe(normPath(project, ".zaly"))
    expect(manager.paths.git).toBe(normPath(dir, "repo"))
    expect(manager.$.permissions).toEqual({
      network: {
        allow: ["blocked.example.com"],
        deny: ["other.example.com", "blocked.example.com"],
      },
      preset: "readonly",
      read: { deny: [".env"] },
      write: {
        allow: ["docs", "../shared", normPath(user, "docs")],
        deny: ["generated", "private"],
      },
    })
    expect(manager.user.$.permissions?.write?.allow).toEqual(["docs"])
    expect(manager.project.$.permissions?.write?.deny).toEqual(["generated"])
  } finally {
    for (const [key, value] of Object.entries(previous)) {
      if (value === undefined) delete process.env[key]
      else process.env[key] = value
    }
  }
})

test("MCP merges trusted project definitions by server name without inheriting credentials", async () => {
  const dir = tmp()
  const cwd = join(dir, "project")
  const projectDir = join(cwd, ".zaly")
  mkdirSync(projectDir, { recursive: true })
  const previous = process.env.ZALY_CONFIG
  process.env.ZALY_CONFIG = join(dir, "user")
  try {
    const user: Config = {
      mcp: {
        docs: {
          headers: { Authorization: "fixture" },
          type: "http",
          url: "https://user.example/mcp",
        },
        local: { command: "docs-mcp", type: "stdio" },
      },
    }
    const project: Config = {
      mcp: { docs: { type: "http", url: "https://project.example/mcp" } },
    }
    const manager = await ConfigManager.load({ cwd, logger: new Logger() })
    await manager.update(user)
    writeFileSync(join(projectDir, "config.json"), JSON.stringify(project))
    await manager.refresh()
    expect(manager.$.mcp).toEqual(user.mcp)

    const observed: Config["mcp"][] = []
    manager.on("update", () => {
      observed.push(manager.$.mcp)
    })
    const id = homePath(projectDir)
    await manager.update({ resources: { [id]: { enabled: true } } })
    expect(manager.$.mcp).toEqual({ ...user.mcp, ...project.mcp })
    await manager.update({ resources: { [id]: { enabled: false } } })
    expect(manager.$.mcp).toEqual(user.mcp)
    expect(manager.project.$.mcp).toBeUndefined()
    expect(observed).toEqual([{ ...user.mcp, ...project.mcp }, user.mcp])
  } finally {
    if (previous === undefined) delete process.env.ZALY_CONFIG
    else process.env.ZALY_CONFIG = previous
  }
})

describe("Project config resource", () => {
  test("rejects writes to a new untrusted project config", async () => {
    const logger = new Logger()
    const user = await ConfigFile.load(tmp(), "user", logger)
    const dir = tmp()
    const project = await ConfigFile.load(
      dir,
      "project",
      logger,
      () => user.$.resources?.[homePath(dir)]?.enabled === true
    )
    await expect(project.update({ reasoning: "high" })).rejects.toThrow(/Trust the project/)
    expect(existsSync(project.path)).toBe(false)

    await user.set(["resources", homePath(project.dir)], { enabled: true })
    await project.update({ reasoning: "high" })
    expect(project.$.reasoning).toBe("high")
  })

  test("uses the user filter for trust and keeps trust across file edits", async () => {
    const logger = new Logger()
    const user = await ConfigFile.load(tmp(), "user", logger)
    const dir = tmp()
    const path = join(dir, "config.json")
    const paths = { dotAgents: [], env: { data: join(dir, "data") } }
    const raw = { plugins: ["npm:example"], reasoning: "high" }
    writeFileSync(path, JSON.stringify(raw))
    touch(join(dir, "commands/review.md"))
    const trusted = () => user.$.resources?.[homePath(dir)]?.enabled === true
    const project = await ConfigFile.load(dir, "project", logger, trusted)
    const manager = () => new ResourceManager({ paths, project, trusted: trusted(), user } as never)
    const pack = new ResourcePack(dir, user, "project")
    expect(trusted()).toBe(false)
    expect(project.$).toEqual({})
    expect(manager().list({ plugin: true })).toEqual([])

    await pack.updateFilter({ commands: ["review.md"] })
    await project.refresh()
    expect(trusted()).toBe(false)
    expect(project.$).toEqual({})
    await expect(pack.commands()).resolves.toEqual([])
    await expect(pack.all("commands")).resolves.toEqual(
      new Map([[join(dir, "commands/review.md"), true]])
    )

    await pack.updateFilter({ enabled: true, commands: [], plugins: [], skills: [], themes: [] })
    await project.refresh()
    expect(trusted()).toBe(true)
    expect(project.$.reasoning).toBe("high")
    const [declared] = manager().list({ plugin: true })
    expect(declared.plugin.uri).toBe("npm:example")
    expect(declared.id).toBe(homePath(declared.dir))
    const plugin = join(declared.dir, "plugins/demo.ts")
    touch(plugin)
    expect(declared.enabled).toBe(false)
    await expect(declared.plugins()).resolves.toEqual([])
    await declared.updateFilter({ enabled: true })
    expect(user.$.resources?.[homePath(declared.dir)]).toEqual({ enabled: true })
    expect(declared.enabled).toBe(true)
    await expect(declared.plugins()).resolves.toEqual([plugin])
    await declared.updateFilter({
      enabled: false,
      commands: [],
      plugins: [],
      skills: [],
      themes: [],
    })
    await declared.updateFilter({ ...declared.filter, enabled: true })
    await expect(declared.plugins()).resolves.toEqual([])
    await expect(pack.commands()).resolves.toEqual([])

    writeFileSync(path, JSON.stringify({ ...raw, reasoning: "low" }))
    await project.refresh()
    expect(trusted()).toBe(true)
    expect(project.$.reasoning).toBe("low")

    await pack.updateFilter({ enabled: false })
    await project.refresh()
    expect(trusted()).toBe(false)
    expect(project.$).toEqual({})
    expect(manager().list({ plugin: true })).toEqual([])
    await expect(project.set(["reasoning"], "medium")).rejects.toThrow(/Trust the project/)
  })
})

describe("ResourceManager", () => {
  test("builds packs by precedence and filters disabled types/scopes/plugins", async () => {
    const root = tmp()
    const projectDir = join(root, "project/.zaly")
    const userDir = join(root, "user/.zaly")
    const dotAgents = join(root, "project/.agents")
    touch(join(projectDir, "skills/project/SKILL.md"))
    touch(join(userDir, "commands/user.md"))
    touch(join(dotAgents, "skills/agent/SKILL.md"))

    const project = config(projectDir, "project", { resources: { ".": { skills: ["**"] } } })
    const user = config(userDir, "user")
    const manager = new ResourceManager(
      {
        paths: { dotAgents: [dotAgents], env: { data: join(projectDir, "data") } },
        project,
        user,
        trusted: true,
      } as never,
      { disabled: ["themes"], logger: undefined as never }
    )

    expect(manager.list().map((pack) => pack.scope)).toEqual(["project", "project", "user", "user"])
    expect(manager.list({ scope: "project" })).toHaveLength(2)
    expect(manager.list({ plugin: true })).toHaveLength(0)
    await expect(manager.get("skills", "project")).resolves.toEqual([])
    const [projectPack, agentsPack] = manager.list({ scope: "project" })
    const skill = "skills/project/SKILL.md"
    await expect(projectPack.all("skills")).resolves.toEqual(
      new Map([[join(projectDir, skill), false]])
    )
    await projectPack.updateFilter({ skills: ["project/SKILL.md"] })
    await expect(projectPack.skills()).resolves.toEqual([])
    await projectPack.updateFilter({ enabled: true, skills: ["project/SKILL.md"] })
    expect(user.$set).toHaveBeenLastCalledWith(["resources", projectPack.id], {
      enabled: true,
      skills: ["project/SKILL.md"],
    })
    expect(project.$set).not.toHaveBeenCalled()
    await agentsPack.updateFilter({ enabled: true, skills: ["agent/SKILL.md"] })

    touch(join(projectDir, "skills/new/SKILL.md"))
    manager.refresh()
    await expect(manager.get("skills", "project")).resolves.toEqual([
      join(projectDir, skill),
      join(dotAgents, "skills/agent/SKILL.md"),
    ])
    await expect(manager.commands()).resolves.toEqual([join(userDir, "commands/user.md")])
    await expect(manager.themes()).resolves.toEqual([])
  })
})

test("resource ownership resolves roots and nested packs with directory boundaries", () => {
  const root = tmp()
  const userDir = join(root, "user")
  const projectDir = join(root, "project")
  const projectPack = join(userDir, "packs", "project-pack")
  const userPack = join(projectDir, "packs", "user-pack")
  const manager = new ResourceManager({
    paths: { dotAgents: [], env: { data: join(root, "data") } },
    project: config(projectDir, "project", { packs: [projectPack] }),
    trusted: true,
    user: config(userDir, "user", { packs: [userPack] }),
  } as never)
  expect(manager.owner(join(projectPack, "plugins", "entry.ts"))?.scope).toBe("project")
  expect(manager.owner(join(userPack, "plugins", "index.ts"))?.scope).toBe("user")
  expect(manager.owner(join(userDir, "plugins", "entry.ts"))?.scope).toBe("user")
  expect(manager.owner(join(projectDir, "plugins", "entry.ts"))?.scope).toBe("project")
  expect(manager.owner(join(`${userDir}-other`, "plugins", "entry.ts"))).toBeUndefined()
})

test("loading a legacy strict config migrates it and emits a console warning", async () => {
  const dir = tmp()
  writeFileSync(
    join(dir, "config.json"),
    JSON.stringify({ permissions: { preset: "strict", read: { deny: ["private"] } } })
  )
  const warn = vi.spyOn(console, "warn").mockImplementation(() => {})
  try {
    const file = await ConfigFile.load(dir, "user", new Logger())
    expect(file.$.permissions).toEqual({ preset: "readonly", read: { deny: ["private"] } })
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('migrated to "readonly"'))
  } finally {
    warn.mockRestore()
  }
})
