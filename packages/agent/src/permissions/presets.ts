import type { Verdict } from "./types.ts"

export type PermissionPresetName = "strict" | "readonly" | "permissive" | "yolo"

export interface PermissionPreset {
  description: string
  rules: Partial<Record<Verdict, string[]>>
}

// oxlint-disable-next-line sort-keys -- ordered from most to least restrictive
export const permissionPresets = {
  strict: {
    description: "Ask before reading or writing files.",
    rules: { ask: ["read(*)", "write(*)"] },
  },
  readonly: {
    description:
      "Allow ordinary workspace reads. Ask before writes and access outside the workspace.",
    rules: { ask: ["write(*)"] },
  },
  permissive: {
    description: "Allow ordinary workspace reads and writes. Ask before accessing sensitive files.",
    rules: { allow: ["write(*)"] },
  },
  yolo: {
    description: "Allow any file access unless overridden by an explicit rule.",
    rules: { allow: ["read(*)", "write(*)"] },
  },
} as const satisfies Record<PermissionPresetName, PermissionPreset>
