import type { PermissionPresetName } from "./presets.ts"

export type FileAccess = "read" | "write"

export type PathRules = {
  allow?: readonly string[]
  deny?: readonly string[]
}

export type McpRules = { tools?: PathRules }

export type FilePolicy = Partial<Record<FileAccess, PathRules>>

export type PermissionOptions = FilePolicy & {
  allow?: (req: PermissionRequest) => Promise<boolean>
  bash?: PathRules
  network?: PathRules
  mcp?: McpRules
  cwd?: string
  preset?: PermissionPresetName
  /** Require explicit approval for writes to this config directory under restricted presets. */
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

export type ResourceAccess =
  | { kind: FileAccess | "network" | "bash"; path: string }
  | { kind: "mcp"; action: string }

export type Suggestion = { access: ResourceAccess }

/** Information passed to `AgentOptions.allow` when an `ask` verdict
 *  needs interactive resolution. Carry-everything shape so the harness
 *  can render a useful prompt: which resource, why the
 *  manager paused, and what rule (if added) would have allowed it. */
export interface PermissionRequest {
  ask: string
  access: ResourceAccess
  desc?: string
  reason: string
  suggestions?: Suggestion[]
  signal?: AbortSignal
  turn?: boolean
}

export type CheckResult =
  | { verdict: "allow" }
  | { verdict: "deny"; reason: string }
  | { verdict: "ask"; reason: string; ask: string; target: string; suggestions?: Suggestion[] }

export type SearchPolicy = { kind: "native" | "deny" } | { kind: "exclude"; denyRead: string[] }

export interface PermissionScope {
  permissions: ToolPermissions
  close: () => void
}

export interface ToolPermissions {
  fetch: (url: URL) => Promise<void>
  mcp: (action: string, signal?: AbortSignal) => Promise<void>
  mcpVisible: () => Promise<(action: string) => boolean>
  search: (path: string) => SearchPolicy
  shell: (cwd: string, unavailable?: string) => Promise<ShellPolicy | undefined>
  request: (access: ResourceAccess, desc: string) => Promise<void>
  read: (path: string) => Promise<void>
  write: (path: string) => Promise<void>
}
