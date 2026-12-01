import type { FilePolicy } from "./types.ts"

import { lstatSync } from "node:fs"
import { join } from "pathe"

// Match SRT's project-root write protections, plus Zaly's own config.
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
  ".zaly",
]

export type PermissionPresetName = "strict" | "readonly" | "permissive" | "yolo"

export interface PermissionPreset {
  description: string
  rules: FilePolicy
}

// oxlint-disable-next-line sort-keys -- ordered from most to least restrictive
export const permissionPresets = {
  strict: {
    description: "Ask before reading or writing files.",
    rules: {},
  },
  readonly: {
    description:
      "Read the whole workspace, including dotfiles. Ask before writes and access outside the workspace.",
    rules: { read: { allow: ["."] } },
  },
  permissive: {
    description:
      "Read and write the whole workspace, including dotfiles. Ask before accessing paths outside it.",
    rules: { read: { allow: ["."] }, write: { allow: ["."] } },
  },
  yolo: {
    description: "Allow any file access unless overridden by an explicit rule.",
    rules: { read: { allow: ["."] }, write: { allow: ["."] } },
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

export function protectedWritePaths(root: string): string[] {
  return [...protectedPaths.map((path) => join(root, path)), ...gitWritePaths(root).deny]
}
