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
      "Allow reads except protected credentials and allow workspace writes. Ask before other writes and unapproved network access.",
    rules: { read: { allow: ["*"] }, write: { allow: ["."] } },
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
  return [...protectedPaths.map((path) => join(root, path)), ...gitWritePaths(root).deny]
}
