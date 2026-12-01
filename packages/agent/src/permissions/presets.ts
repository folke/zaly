import type { FilePolicy } from "./types.ts"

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
