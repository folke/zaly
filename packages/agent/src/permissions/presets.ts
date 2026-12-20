import type { PermissionOptions } from "./types.ts"

import { normPath } from "@zaly/shared"
import { zalyPaths } from "@zaly/shared/paths"
import { lstatSync } from "node:fs"
import { join } from "pathe"

// Match SRT's project-root write protections. Zaly config uses approval instead.
const protectedPaths = [
  ".gitconfig",
  ".gitmodules",
  ".bashrc",
  ".bash_profile",
  ".zshrc",
  ".zprofile",
  ".profile",
  ".ripgreprc",
  ".mcp.json",
  ".vscode",
  ".idea",
  ".claude/commands",
  ".claude/agents",
]

/** Writable temp/cache/state roots used by permissive; never whole tool installations. */
export function permissiveWritePaths({
  env = process.env,
  platform = process.platform,
}: { env?: NodeJS.ProcessEnv; platform?: NodeJS.Platform } = {}) {
  const path = (key: string, fallback: string): string => {
    const value = env[key]
    return value?.length ? value : fallback
  }
  const cargo = path("CARGO_HOME", "~/.cargo")
  const gradle = path("GRADLE_USER_HOME", "~/.gradle")
  let pnpmHome = join(path("XDG_DATA_HOME", "~/.local/share"), "pnpm")
  if (platform === "darwin") pnpmHome = "~/Library/pnpm"
  if (platform === "win32" && env.LOCALAPPDATA) pnpmHome = join(env.LOCALAPPDATA, "pnpm")
  const pnpm = path("PNPM_HOME", pnpmHome)
  const go =
    path("GOPATH", "~/go")
      .split(platform === "win32" ? ";" : ":")
      .find(Boolean) ?? "~/go"
  const temp =
    platform === "win32"
      ? path("TEMP", path("TMP", join(path("SystemRoot", path("windir", "C:/Windows")), "temp")))
      : path("TMPDIR", path("TMP", path("TEMP", "/tmp")))
  return {
    bun: [path("BUN_INSTALL_CACHE_DIR", join(path("BUN_INSTALL", "~/.bun"), "install/cache"))],
    cache: [
      path("XDG_CACHE_HOME", "~/.cache"),
      ...(platform === "darwin" ? ["~/Library/Caches"] : []),
    ],
    cargo: [join(cargo, "registry"), join(cargo, "git")],
    go: [path("GOMODCACHE", join(go, "pkg/mod"))],
    gradle: [join(gradle, "caches"), join(gradle, "wrapper/dists")],
    ivy: ["~/.ivy2/cache"],
    maven: [join(path("MAVEN_USER_HOME", "~/.m2"), "repository")],
    npm: [
      path(
        "npm_config_cache",
        path(
          "NPM_CONFIG_CACHE",
          platform === "win32" && env.LOCALAPPDATA ? join(env.LOCALAPPDATA, "npm-cache") : "~/.npm"
        )
      ),
    ],
    nuget: [path("NUGET_PACKAGES", "~/.nuget/packages")],
    pnpm: [join(pnpm, "store")],
    ruby: [path("BUNDLE_USER_CACHE", "~/.bundle/cache"), path("GEM_SPEC_CACHE", "~/.gem/specs")],
    state: [path("XDG_STATE_HOME", "~/.local/state")],
    tmp: [...new Set([...(platform === "win32" ? [] : ["/tmp"]), temp])],
    yarn: ["~/.yarn/berry/cache"],
  }
}

export type PermissionPresetName = "strict" | "readonly" | "permissive" | "yolo"

export interface PermissionPreset {
  description: string
  rules: Pick<PermissionOptions, "mcp" | "network" | "read" | "write">
}

// oxlint-disable-next-line sort-keys -- ordered from most to least restrictive
export const permissionPresets = {
  strict: {
    description: "Ask before reading or writing files.",
    rules: {},
  },
  readonly: {
    description:
      "Allow reads except protected credentials. Ask before writes and unapproved network access.",
    rules: { read: { allow: ["*"] } },
  },
  permissive: {
    description:
      "Allow reads except protected credentials and allow writes to the workspace, temporary directories, and common cache/state directories. Ask before other writes and unapproved network access.",
    rules: {
      read: { allow: ["*"] },
      write: {
        get allow() {
          return [".", ...Object.values(permissiveWritePaths()).flat()]
        },
      },
    },
  },
  yolo: {
    description: "Allow any file access unless overridden by an explicit rule.",
    rules: {
      mcp: { tools: { allow: ["*"] } },
      network: { allow: ["*"] },
      read: { allow: ["*"] },
      write: { allow: ["*"] },
    },
  },
} as const satisfies Record<PermissionPresetName, PermissionPreset>

export function gitWritePaths(root: string) {
  const path = join(root, ".git")
  const entry = lstatSync(path, { throwIfNoEntry: false })
  return {
    allow: entry?.isDirectory() ? path : undefined,
    deny: entry && !entry.isDirectory() ? [path] : [join(path, "hooks"), join(path, "config")],
  }
}

export function protectedReadPaths(): string[] {
  const env = process.env
  const dataHome = normPath(env.XDG_DATA_HOME?.length ? env.XDG_DATA_HOME : "~/.local/share")
  return [
    normPath(
      env.CLAUDE_CONFIG_DIR?.length ? env.CLAUDE_CONFIG_DIR : "~/.claude",
      ".credentials.json"
    ),
    normPath(env.CODEX_HOME?.length ? env.CODEX_HOME : "~/.codex", "auth.json"),
    join(dataHome, "opencode", "auth.json"),
    join(zalyPaths.env.state, "auth.json"),
    join(zalyPaths.env.state, "mcp-auth.json"),
  ]
}

export function protectedWritePaths(root: string): string[] {
  return [
    ...protectedPaths.map((path) => join(root, path)),
    ...gitWritePaths(root).deny,
    ...protectedReadPaths(),
  ]
}
