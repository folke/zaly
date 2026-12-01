import type { PermissionPresetName } from "./presets.ts"

export type FileAccess = "read" | "write"

export type PathRules = {
  allow?: readonly string[]
  deny?: readonly string[]
}

export type FilePolicy = Partial<Record<FileAccess, PathRules>>

export type PermissionOptions = FilePolicy & {
  network?: PathRules
  cwd?: string
  preset?: PermissionPresetName
  /** Protect this config directory from writes under restricted presets. */
  projectConfigDir?: string
  root?: string
}

export type ShellPolicy = {
  allowRead: readonly string[]
  allowWrite: readonly string[]
  denyRead: readonly string[]
  denyWrite: readonly string[]
  /** Keep SRT's default reads, subject to explicit read denies. */
  readAll?: boolean
  network?: PathRules
  /** Temporary destinations registered for this command only. */
  networkGrants?: readonly string[]
  askNetwork?: (destination: string) => Promise<boolean>
}

export type ResourceAccess = { kind: FileAccess | "network"; path: string }

export type Suggestion = { access: ResourceAccess }

export type CheckResult =
  | { verdict: "allow" }
  | { verdict: "deny"; reason: string }
  | { verdict: "ask"; reason: string; ask: string; target: string; suggestions?: Suggestion[] }

export type SearchPolicy = { kind: "native" | "deny" } | { kind: "exclude"; denyRead: string[] }

export interface ToolPermissions {
  fetch: (url: URL) => Promise<void>
  search: (path: string) => SearchPolicy
  shell: (cwd: string) => Promise<ShellPolicy | undefined>
  request: (access: ResourceAccess, desc: string) => Promise<void>
  read: (path: string) => Promise<void>
  write: (path: string) => Promise<void>
}
