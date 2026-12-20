import type { PermissionOptions } from "../src/permissions/index.ts"
import type { permissionPresets } from "../src/permissions/presets.ts"

import { normPath } from "@zaly/shared"
import { zalyPaths } from "@zaly/shared/paths"
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "pathe"
import { afterEach, beforeEach, expect, test, vi } from "vitest"
import { PermissionManager } from "../src/permissions/manager.ts"
import { permissiveWritePaths } from "../src/permissions/presets.ts"

let cwd: string
beforeEach(() => {
  cwd = normPath(realpathSync(mkdtempSync(join(tmpdir(), "zaly-presets-"))))
  mkdirSync(join(cwd, ".git"))
})
afterEach(() => rmSync(cwd, { force: true, recursive: true }))

function manager(preset: keyof typeof permissionPresets, overrides?: Partial<PermissionOptions>) {
  return new PermissionManager({ cwd, preset, root: cwd, ...overrides })
}

test.each([
  ["strict", "ask", "ask"],
  ["readonly", "allow", "ask"],
  ["permissive", "allow", "allow"],
  ["yolo", "allow", "allow"],
] as const)("%s file policy", (preset, read, write) => {
  const m = manager(preset)
  expect(m.check({ kind: "read", path: `${cwd}/src/index.ts` }).verdict).toBe(read)
  expect(m.check({ kind: "write", path: `${cwd}/src/index.ts` }).verdict).toBe(write)
  expect(m.check({ kind: "read", path: `${cwd}/.env` }).verdict).toBe(read)
  expect(m.check({ kind: "write", path: `${cwd}/.env` }).verdict).toBe(write)
})

test.each(["readonly", "permissive"] as const)(
  "%s allows reads but not writes outside the project by default",
  (preset) => {
    const outside = normPath("~/zaly-outside-workspace/external.txt")
    const m = manager(preset, { read: { deny: ["secret"] } })
    expect(m.check({ kind: "read", path: outside }).verdict).toBe("allow")
    expect(m.check({ kind: "write", path: outside }).verdict).toBe("ask")
    expect(m.check({ kind: "read", path: join(cwd, "secret") }).verdict).toBe("deny")
    expect(m.search(cwd)).toEqual({ denyRead: [join(cwd, "secret")], kind: "exclude" })
    expect(m.shell(cwd)).toMatchObject({
      allowRead: [],
      denyRead: expect.arrayContaining([join(cwd, "secret")]),
      readAll: true,
    })
  }
)

test.each(["strict", "readonly", "permissive", "yolo"] as const)(
  "%s credential and network defaults",
  (preset) => {
    const m = manager(preset, { read: { allow: ["*"] } })
    const shell = m.shell(cwd)
    const { CLAUDE_CONFIG_DIR: claude, CODEX_HOME: codex, XDG_DATA_HOME: data } = process.env
    for (const path of [
      normPath(claude?.length ? claude : "~/.claude", ".credentials.json"),
      normPath(codex?.length ? codex : "~/.codex", "auth.json"),
      normPath(data?.length ? data : "~/.local/share", "opencode", "auth.json"),
      join(zalyPaths.env.state, "auth.json"),
      join(zalyPaths.env.state, "mcp-auth.json"),
    ]) {
      expect(m.check({ kind: "read", path }).verdict).toBe(preset === "yolo" ? "allow" : "deny")
      if (preset !== "yolo") expect(shell?.denyRead).toContain(path)
    }
    for (const path of [
      "~/.ssh",
      "~/.gnupg",
      "~/.gitconfig",
      "~/.git-credentials",
      "~/.config/gh/hosts.yml",
      "~/.netrc",
      "~/.aws/credentials",
      "~/.aws/sso/cache",
    ]) {
      const target = normPath(path)
      expect(m.check({ kind: "read", path: target }).verdict).toBe("allow")
      expect(shell?.denyRead ?? []).not.toContain(target)
    }
    expect(m.check({ kind: "network", path: "example.com:443" }).verdict).toBe(
      preset === "yolo" ? "allow" : "ask"
    )
  }
)

test("a strict policy can opt into read-all without granting writes", () => {
  const path = join(cwd, "..", "external.txt")
  const m = manager("strict", { read: { allow: ["*"] } })
  expect(m.check({ kind: "read", path }).verdict).toBe("allow")
  expect(m.check({ kind: "write", path }).verdict).toBe("ask")
  expect(m.shell(cwd)).toMatchObject({ allowRead: [], allowWrite: [], readAll: true })
})

test("explicit denies win over presets and session grants", () => {
  const m = manager("yolo", { read: { deny: [".env"] } })
  const access = { kind: "read", path: `${cwd}/.env` } as const
  expect(m.check(access, [access]).verdict).toBe("deny")
  expect(m.shell(cwd, [access])).toMatchObject({
    allowRead: [],
    // The '/' write root is a POSIX sandbox policy.
    ...(process.platform !== "win32" ? { allowWrite: expect.arrayContaining(["/"]) } : {}),
    denyRead: [access.path],
    readAll: true,
  })
})

test("restricted file tools and Bash share project write protections", () => {
  const m = manager("permissive")
  const shell = m.shell(cwd)
  for (const relative of [
    ".bashrc",
    ".mcp.json",
    ".vscode/tasks.json",
    ".claude/agents/demo.md",
    ".git/hooks/probe",
    ".git/config",
  ]) {
    const path = `${cwd}/${relative}`
    expect(m.check({ kind: "read", path }).verdict).toBe("allow")
    expect(m.check({ kind: "write", path }, [{ kind: "write", path }]).verdict).toBe("deny")
  }
  expect(shell?.allowWrite).toContain(`${cwd}/.git`)
  expect(shell?.denyWrite).toEqual(
    expect.arrayContaining([`${cwd}/.git/hooks`, `${cwd}/.git/config`, `${cwd}/.zaly`])
  )
  expect(m.check({ kind: "write", path: `${cwd}/.git/index` }).verdict).toBe("allow")
  expect(manager("yolo").check({ kind: "write", path: `${cwd}/.bashrc` }).verdict).toBe("allow")
  expect(manager("yolo").shell(cwd)).toBeUndefined()
})

test("a nested config stays protected without narrowing repo-wide preset writes", () => {
  const projectConfigDir = join(cwd, "app", ".zaly")
  mkdirSync(projectConfigDir, { recursive: true })
  const path = join(projectConfigDir, "config.json")
  const m = manager("permissive", { projectConfigDir })
  expect(m.check({ kind: "write", path }).verdict).toBe("ask")
  expect(m.check({ kind: "write", path: join(cwd, "other", "file") }).verdict).toBe("allow")
  expect(m.shell(cwd)?.denyWrite).toContain(projectConfigDir)
  expect(m.shell(cwd)?.allowWrite).toContain(cwd)
  expect(manager("yolo", { projectConfigDir }).shell(cwd)).toBeUndefined()
})

test("configured paths resolve relative to the project config directory", () => {
  const projectConfigDir = join(cwd, "app", ".zaly")
  mkdirSync(projectConfigDir, { recursive: true })
  const m = manager("strict", {
    projectConfigDir,
    write: { allow: ["docs"], deny: ["docs/private"] },
  })
  expect(m.check({ kind: "write", path: join(cwd, "app", "docs", "file") }).verdict).toBe("allow")
  expect(
    m.check({ kind: "write", path: join(cwd, "app", "docs", "private", "file") }).verdict
  ).toBe("deny")
  expect(m.check({ kind: "write", path: join(cwd, "docs", "file") }).verdict).toBe("ask")
})

test("a temporary project write grant also makes Git an explicit write root", () => {
  const m = manager("readonly")
  const grants = [{ kind: "write", path: cwd }] as const
  expect(m.shell(cwd)?.allowWrite).toEqual([])
  expect(m.shell(cwd, grants)?.allowWrite).toEqual([cwd, `${cwd}/.git`])
  expect(manager("readonly", { write: { deny: [".git"] } }).shell(cwd, grants)?.allowWrite).toEqual(
    [cwd]
  )
})

test("a linked worktree's Git pointer is protected but not a write root", () => {
  const path = join(cwd, ".git")
  rmSync(path, { recursive: true })
  writeFileSync(path, "gitdir: ../other/.git/worktrees/test\n")
  const m = manager("permissive")
  expect(m.check({ kind: "write", path }).verdict).toBe("deny")
  expect(m.shell(cwd)?.allowWrite).toContain(cwd)
  expect(m.shell(cwd)?.allowWrite).not.toContain(path)
  expect(m.shell(cwd)?.denyWrite).toContain(path)
})

test("specific write grants and deny carve-outs reach Bash", () => {
  const m = manager("readonly", { write: { allow: ["docs", "docs/out/skip"], deny: ["docs/out"] } })
  expect(m.check({ kind: "write", path: `${cwd}/docs/a` }).verdict).toBe("allow")
  expect(m.check({ kind: "write", path: `${cwd}/docs/out/skip` }).verdict).toBe("deny")
  expect(m.shell(cwd)).toMatchObject({
    allowWrite: [`${cwd}/docs`],
    denyWrite: expect.arrayContaining([`${cwd}/docs/out`]),
  })
})

test("unsandboxed Bash rules are project-scoped and independent of file rules", () => {
  const access = { kind: "bash", path: join(cwd, "src") } as const
  expect(manager("strict").check(access)).toMatchObject({
    suggestions: [{ access: { kind: "bash", path: normPath(cwd) } }],
    verdict: "ask",
  })
  const m = manager("strict", { bash: { allow: ["."], deny: ["private"] } })
  expect(m.check(access).verdict).toBe("allow")
  expect(m.check({ ...access, path: join(cwd, "private") }).verdict).toBe("deny")
  expect(m.check({ ...access, kind: "read" }).verdict).toBe("ask")
  expect(manager("yolo").requiresShellSandbox).toBe(false)
  const restricted = manager("yolo", { network: { deny: ["example.com"] } })
  expect(restricted.requiresShellSandbox).toBe(true)
  expect(restricted.check(access).verdict).toBe("ask")
})

test("shell fallback reuses the turn grant and rejects a late approval", async () => {
  const pending = Promise.withResolvers<boolean>()
  const prompted = Promise.withResolvers<void>()
  let prompts = 0
  const m = manager("strict", {
    allow: async () => {
      if (++prompts === 1) return true
      prompted.resolve()
      return pending.promise
    },
  })
  const scope = m.scope()
  const unavailable = "Sandboxing is not available on Windows."
  await expect(scope.permissions.shell(cwd, unavailable)).resolves.toBeUndefined()
  await expect(scope.permissions.shell(cwd, unavailable)).resolves.toBeUndefined()
  expect(prompts).toBe(1)
  scope.close()
  const next = m.scope()
  const result = next.permissions.shell(cwd, unavailable)
  await prompted.promise
  expect(prompts).toBe(2)
  next.close()
  pending.resolve(true)
  await expect(result).rejects.toThrow("The requesting turn has ended.")
})

test.each([
  ["strict", "ask"],
  ["readonly", "ask"],
  ["permissive", "ask"],
  ["yolo", "allow"],
] as const)("%s defaults to %s for unmatched MCP actions", (preset, verdict) => {
  expect(manager(preset).check({ action: "docs.lookup", kind: "mcp" }).verdict).toBe(verdict)
})

test("closed scopes allow background MCP calls permitted by current policy without prompting", async () => {
  let prompts = 0
  let current = manager("readonly", { mcp: { tools: { allow: ["camera.snapshot"] } } })
  const scope = current.scope(
    async () => current,
    async () => {
      prompts++
      return true
    }
  )
  scope.close()
  await expect(scope.permissions.mcp("camera.snapshot")).resolves.toBeUndefined()
  expect(prompts).toBe(0)
  current = manager("readonly", { mcp: { tools: { deny: ["camera.snapshot"] } } })
  await expect(scope.permissions.mcp("camera.snapshot")).rejects.toMatchObject({
    code: "PERMISSION_DENIED",
    data: { verdict: "deny" },
  })
  expect(prompts).toBe(0)
})

test("closed scopes revoke turn grants and never start another approval", async () => {
  let prompts = 0
  let current = manager("readonly")
  const scope = current.scope(
    async () => current,
    async () => {
      prompts++
      return true
    }
  )
  await scope.permissions.mcp("camera.snapshot")
  await scope.permissions.mcp("camera.snapshot")
  expect(prompts).toBe(1)
  scope.close()
  await expect(scope.permissions.mcp("camera.snapshot")).rejects.toThrow(
    "The requesting turn has ended."
  )
  expect(prompts).toBe(1)
  current = manager("readonly", { mcp: { tools: { allow: ["camera.snapshot"] } } })
  await expect(scope.permissions.mcp("camera.snapshot")).resolves.toBeUndefined()
  expect(prompts).toBe(1)
})

test("MCP approvals pending at turn end cannot authorize background calls", async () => {
  const pending = Promise.withResolvers<boolean>()
  const prompted = Promise.withResolvers<void>()
  const scope = manager("readonly").scope(undefined, async () => {
    prompted.resolve()
    return pending.promise
  })
  const result = scope.permissions.mcp("camera.snapshot")
  await prompted.promise
  scope.close()
  pending.resolve(true)
  await expect(result).rejects.toThrow("The requesting turn has ended.")
})

test("background MCP authorization still respects cancellation", async () => {
  const scope = manager("yolo").scope()
  scope.close()
  const ac = new AbortController()
  ac.abort(new Error("cancelled background call"))
  await expect(scope.permissions.mcp("camera.snapshot", ac.signal)).rejects.toThrow(
    "cancelled background call"
  )
})

test("a turn grant cannot survive closure during authorization", async () => {
  const first = manager("readonly")
  const scope = first.scope(undefined, async () => true)
  await scope.permissions.mcp("camera.snapshot")
  const check = first.check.bind(first)
  first.check = (access, grants) => {
    const result = check(access, grants)
    scope.close()
    return result
  }
  await expect(scope.permissions.mcp("camera.snapshot")).rejects.toThrow(
    "The requesting turn has ended."
  )
})

test.each(["strict", "readonly", "permissive"] as const)(
  "%s asks for the config directory and shares approval with plugins and Bash",
  async (preset) => {
    const config = join(cwd, ".zaly")
    mkdirSync(config)
    const file = join(config, "config.json")
    const plugin = join(config, "plugins", "example.ts")
    const allow = vi.fn(async () => true)
    const m = manager(preset)
    const scope = m.scope(undefined, allow)
    const access = { kind: "write", path: file } as const
    expect(m.check(access)).toMatchObject({ verdict: "ask", target: config })
    expect(m.shell(cwd, [{ kind: "read", path: cwd }])?.denyWrite).toContain(config)
    await scope.permissions.write(file)
    expect(allow).toHaveBeenCalledWith(
      expect.objectContaining({ access: { kind: "write", path: config }, turn: true })
    )
    await scope.permissions.write(plugin)
    expect(allow).toHaveBeenCalledTimes(1)
    const policy = m.shell(cwd, [
      { kind: "read", path: cwd },
      { kind: "write", path: config },
    ])
    expect(policy?.allowWrite).toContain(config)
    expect(policy?.denyWrite).not.toContain(config)
    scope.close()
    await expect(scope.permissions.write(file)).rejects.toThrow("The requesting turn has ended.")
    expect(m.check(access).verdict).toBe("ask")
  }
)

test("broad grants do not silently unlock config, but explicit config allows do", () => {
  const config = join(cwd, ".zaly")
  const file = join(config, "config.json")
  const broad = [{ kind: "write", path: cwd }] as const
  const m = manager("permissive", { write: { allow: [cwd] } })
  expect(m.check({ kind: "write", path: file }, broad).verdict).toBe("ask")
  expect(m.shell(cwd, broad)?.denyWrite).toContain(config)
  const explicit = manager("permissive", { write: { allow: [config] } })
  expect(explicit.check({ kind: "write", path: file }).verdict).toBe("allow")
  expect(explicit.shell(cwd)?.denyWrite).not.toContain(config)
  const onlyFile = manager("permissive", { write: { allow: [file] } })
  expect(onlyFile.check({ kind: "write", path: file }).verdict).toBe("allow")
  expect(onlyFile.check({ kind: "write", path: join(config, "other.json") }).verdict).toBe("ask")
  expect(onlyFile.shell(cwd)?.denyWrite).toContain(config)
})

test("explicit config write denies cannot be overridden by directory approval", async () => {
  const config = join(cwd, ".zaly")
  const file = join(config, "config.json")
  const m = manager("permissive", { write: { deny: [file] } })
  const allow = vi.fn(async () => true)
  const scope = m.scope(undefined, allow)
  await scope.permissions.write(join(config, "plugins", "example.ts"))
  await expect(scope.permissions.write(file)).rejects.toMatchObject({
    code: "PERMISSION_DENIED",
    data: { verdict: "deny" },
  })
  expect(allow).toHaveBeenCalledTimes(1)
  const policy = await scope.permissions.shell(cwd)
  expect(policy?.denyWrite).toContain(file)
  expect(policy?.denyWrite).not.toContain(config)
})

test("rejecting config approval leaves the directory protected", async () => {
  const config = join(cwd, ".zaly")
  const m = manager("permissive")
  const scope = m.scope(undefined, async () => false)
  await expect(scope.permissions.write(join(config, "config.json"))).rejects.toMatchObject({
    code: "PERMISSION_DENIED",
  })
  const policy = await scope.permissions.shell(cwd)
  expect(policy?.denyWrite).toContain(config)
})

test("config approval cannot follow a child symlink outside the directory", () => {
  const config = join(cwd, ".zaly")
  const outside = join(cwd, "outside")
  mkdirSync(config)
  mkdirSync(outside)
  symlinkSync(outside, join(config, "linked"), "junction")
  const m = manager("permissive")
  const access = { kind: "write", path: join(config, "linked", "new.json") } as const
  expect(m.check(access, [{ kind: "write", path: config }]).verdict).toBe("deny")
  // The target follows its own policy when explicitly addressed.
  expect(m.check({ kind: "write", path: join(outside, "new.json") }).verdict).toBe("allow")
})

test("changing a config symlink while approval is pending requires another approval", async () => {
  const first = join(cwd, "first-config")
  const second = join(cwd, "second-config")
  const config = join(cwd, ".zaly")
  mkdirSync(first)
  mkdirSync(second)
  symlinkSync(first, config, "junction")
  const pending = Promise.withResolvers<boolean>()
  const requested = Promise.withResolvers<void>()
  const m = manager("permissive")
  const scope = m.scope(undefined, async () => {
    requested.resolve()
    return pending.promise
  })
  const write = scope.permissions.write(join(config, "config.json"))
  await requested.promise
  rmSync(config)
  symlinkSync(second, config, "junction")
  pending.resolve(true)
  await expect(write).rejects.toThrow("The requested path changed while awaiting approval.")
  expect(m.check({ kind: "write", path: join(config, "config.json") }).verdict).toBe("ask")
})

test("permissive defines named temp/cache/state write groups", () => {
  expect(permissiveWritePaths({ env: {}, platform: "linux" })).toEqual({
    bun: ["~/.bun/install/cache"],
    cache: ["~/.cache"],
    cargo: ["~/.cargo/registry", "~/.cargo/git"],
    go: ["~/go/pkg/mod"],
    gradle: ["~/.gradle/caches", "~/.gradle/wrapper/dists"],
    ivy: ["~/.ivy2/cache"],
    maven: ["~/.m2/repository"],
    npm: ["~/.npm"],
    nuget: ["~/.nuget/packages"],
    pnpm: ["~/.local/share/pnpm/store"],
    ruby: ["~/.bundle/cache", "~/.gem/specs"],
    state: ["~/.local/state"],
    tmp: ["/tmp"],
    yarn: ["~/.yarn/berry/cache"],
  })
})

test("cache groups honor XDG and package-manager environment overrides", () => {
  const paths = permissiveWritePaths({
    env: {
      BUN_INSTALL: "/tools/bun",
      CARGO_HOME: "/tools/cargo",
      GOPATH: "/tools/go:/other/go",
      GRADLE_USER_HOME: "/tools/gradle",
      MAVEN_USER_HOME: "/tools/maven",
      NPM_CONFIG_CACHE: "/cache/npm",
      NUGET_PACKAGES: "/cache/nuget",
      XDG_CACHE_HOME: "/cache",
      XDG_STATE_HOME: "/state",
      XDG_DATA_HOME: "/data",
    },
    platform: "linux",
  })
  expect(paths).toMatchObject({
    bun: ["/tools/bun/install/cache"],
    cache: ["/cache"],
    cargo: ["/tools/cargo/registry", "/tools/cargo/git"],
    go: ["/tools/go/pkg/mod"],
    gradle: ["/tools/gradle/caches", "/tools/gradle/wrapper/dists"],
    maven: ["/tools/maven/repository"],
    npm: ["/cache/npm"],
    nuget: ["/cache/nuget"],
    pnpm: ["/data/pnpm/store"],
    state: ["/state"],
  })
  expect(
    permissiveWritePaths({
      env: { BUN_INSTALL_CACHE_DIR: "/bun-cache", GOMODCACHE: "/go-cache", PNPM_HOME: "/pnpm" },
      platform: "linux",
    })
  ).toMatchObject({ bun: ["/bun-cache"], go: ["/go-cache"], pnpm: ["/pnpm/store"] })
  expect(
    permissiveWritePaths({
      env: { BUN_INSTALL: "", XDG_CACHE_HOME: "", XDG_STATE_HOME: "" },
      platform: "linux",
    })
  ).toMatchObject({ bun: ["~/.bun/install/cache"], cache: ["~/.cache"], state: ["~/.local/state"] })
})

test("platform-specific cache paths remain narrow", () => {
  expect(permissiveWritePaths({ env: {}, platform: "darwin" }).cache).toEqual([
    "~/.cache",
    "~/Library/Caches",
  ])
  expect(
    permissiveWritePaths({
      env: { LOCALAPPDATA: "C:/Users/test/AppData/Local", GOPATH: "C:/Go;D:/Go" },
      platform: "win32",
    })
  ).toMatchObject({
    go: ["C:/Go/pkg/mod"],
    npm: ["C:/Users/test/AppData/Local/npm-cache"],
    pnpm: ["C:/Users/test/AppData/Local/pnpm/store"],
  })
})

test("only permissive allows the configured cache roots and explicit denies still win", () => {
  const saved = { ...process.env }
  process.env.XDG_CACHE_HOME = join(cwd, "..", "tool-cache")
  process.env.XDG_STATE_HOME = join(cwd, "..", "tool-state")
  try {
    const cache = join(process.env.XDG_CACHE_HOME, "pkg", "data")
    const state = join(process.env.XDG_STATE_HOME, "tool", "state.json")
    for (const preset of ["strict", "readonly", "permissive"] as const) {
      const p = manager(preset)
      expect(p.check({ kind: "write", path: cache }).verdict).toBe(
        preset === "permissive" ? "allow" : "ask"
      )
      expect(p.check({ kind: "write", path: state }).verdict).toBe(
        preset === "permissive" ? "allow" : "ask"
      )
    }
    const denied = manager("permissive", { write: { deny: [process.env.XDG_CACHE_HOME] } })
    expect(denied.check({ kind: "write", path: cache }).verdict).toBe("deny")
    expect(denied.shell(cwd)?.denyWrite).toContain(normPath(process.env.XDG_CACHE_HOME))
  } finally {
    for (const key of ["XDG_CACHE_HOME", "XDG_STATE_HOME"]) {
      if (saved[key] === undefined) delete process.env[key]
      else process.env[key] = saved[key]
    }
  }
})

test("permissive does not allow package binaries, configuration, or neighboring home directories", () => {
  const p = manager("permissive")
  for (const path of [
    "~/.bun/bin/bun",
    "~/.cargo/bin/tool",
    "~/.cargo/config.toml",
    "~/.gradle/gradle.properties",
    "~/.m2/settings.xml",
    "~/.npmrc",
    "~/.config/tool/config.json",
  ]) {
    expect(p.check({ kind: "write", path: normPath(path) }).verdict).toBe("ask")
  }
})

test("credential stores remain write-denied even if located in an allowed state directory", () => {
  const saved = { ...process.env }
  process.env.XDG_STATE_HOME = join(cwd, "..", "tool-state")
  process.env.ZALY_STATE = join(process.env.XDG_STATE_HOME, "zaly")
  try {
    const p = manager("permissive")
    for (const name of ["auth.json", "mcp-auth.json"]) {
      const path = join(process.env.ZALY_STATE, name)
      expect(p.check({ kind: "read", path }).verdict).toBe("deny")
      expect(p.check({ kind: "write", path }).verdict).toBe("deny")
      expect(p.shell(cwd)?.denyWrite).toContain(normPath(path))
    }
  } finally {
    for (const key of ["XDG_STATE_HOME", "ZALY_STATE"]) {
      if (saved[key] === undefined) delete process.env[key]
      else process.env[key] = saved[key]
    }
  }
})

test.each([
  { env: {}, platform: "linux", expected: ["/tmp"] },
  { env: { TMPDIR: "/custom/tmp" }, platform: "linux", expected: ["/tmp", "/custom/tmp"] },
  { env: { TMPDIR: "", TMP: "/custom/tmp" }, platform: "linux", expected: ["/tmp", "/custom/tmp"] },
  { env: { TEMP: "/custom/temp" }, platform: "linux", expected: ["/tmp", "/custom/temp"] },
  { env: { TMPDIR: "/tmp" }, platform: "linux", expected: ["/tmp"] },
  {
    env: { TMPDIR: "/var/folders/session/T" },
    platform: "darwin",
    expected: ["/tmp", "/var/folders/session/T"],
  },
  {
    env: { TEMP: "C:/Temp", TMP: "D:/Temp", TMPDIR: "E:/Temp" },
    platform: "win32",
    expected: ["C:/Temp"],
  },
  { env: { TMP: "D:/Temp" }, platform: "win32", expected: ["D:/Temp"] },
  { env: { SystemRoot: "D:/Windows" }, platform: "win32", expected: ["D:/Windows/temp"] },
] satisfies { env: NodeJS.ProcessEnv; platform: NodeJS.Platform; expected: string[] }[])(
  "temporary write roots honor OS environment precedence: $platform $env",
  ({ env, platform, expected }) => {
    expect(permissiveWritePaths({ env, platform }).tmp).toEqual(expected)
  }
)

test.each([
  ["strict", "ask"],
  ["readonly", "ask"],
  ["permissive", "allow"],
  ["yolo", "allow"],
] as const)("%s temporary directory writes are %s", (preset, verdict) => {
  const target = join(realpathSync(tmpdir()), "zaly-shared-temp-output.txt")
  expect(manager(preset).check({ kind: "write", path: target }).verdict).toBe(verdict)
  expect(
    manager(preset, { write: { deny: [target] } }).check({ kind: "write", path: target }).verdict
  ).toBe("deny")
})
