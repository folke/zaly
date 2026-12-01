import type { PermissionPresetName } from "./presets.ts"
import type {
  CheckResult,
  FileAccess,
  FilePolicy,
  PermissionOptions,
  ResourceAccess,
  SearchPolicy,
  ShellPolicy,
} from "./types.ts"

import { AiError } from "@zaly/ai"
import { gitRoot, normPath } from "@zaly/shared"
import { canonicalPath, containsPath, validatePermissionPaths } from "./policy.ts"
import { permissionPresets } from "./presets.ts"

type ResolvedPolicy = Record<FileAccess, { allow: string[]; deny: string[] }>

function allowedRoots({ allow, deny }: ResolvedPolicy[FileAccess]): string[] {
  return allow.filter((path) => !deny.some((root) => containsPath(root, path)))
}

export class PermissionManager {
  readonly cwd: string
  readonly #preset: PermissionPresetName
  readonly #config: FilePolicy
  #workspaces: string[]
  #grants: Record<FileAccess, string[]> = { read: [], write: [] }
  #paths: ResolvedPolicy

  constructor(opts: PermissionOptions = {}) {
    const { cwd, workspaces, ...config } = opts
    validatePermissionPaths(config)
    this.cwd = canonicalPath(normPath(cwd))
    this.#preset = opts.preset ?? "readonly"
    this.#config = config
    this.#workspaces = [
      ...new Set([
        gitRoot(this.cwd) ?? this.cwd,
        ...(workspaces ?? []).map((p) => canonicalPath(normPath(this.cwd, p))),
      ]),
    ]
    this.#paths = this.#resolve()
  }

  get workspaces(): readonly string[] {
    return this.#workspaces
  }

  addWorkspace(path: string): void {
    const abs = canonicalPath(normPath(this.cwd, path))
    if (!this.#workspaces.includes(abs)) this.#workspaces.push(abs)
    this.#paths = this.#resolve()
  }

  removeWorkspace(path: string): void {
    const abs = canonicalPath(normPath(this.cwd, path))
    this.#workspaces = this.#workspaces.filter((p) => p !== abs)
    this.#paths = this.#resolve()
  }

  grant(access: ResourceAccess): void {
    this.#grants[access.kind].push(canonicalPath(normPath(this.cwd, access.path)))
    this.#paths = this.#resolve()
  }

  #resolve(): ResolvedPolicy {
    const defaults: FilePolicy = permissionPresets[this.#preset].rules
    const resolve = (paths: readonly string[], deny: boolean) => [
      ...new Set(
        paths.flatMap((p) => {
          const absolute = p.startsWith("/") || p.startsWith("~") || /^[A-Za-z]:[\\/]/.test(p)
          const names = absolute ? [normPath(p)] : this.#workspaces.map((root) => normPath(root, p))
          return names.flatMap((name) =>
            deny ? [name, canonicalPath(name)] : [canonicalPath(name)]
          )
        })
      ),
    ]
    const scope = (kind: FileAccess) => ({
      allow: [
        ...resolve([...(defaults[kind]?.allow ?? []), ...(this.#config[kind]?.allow ?? [])], false),
        ...this.#grants[kind],
      ],
      deny: resolve(this.#config[kind]?.deny ?? [], true),
    })
    return { read: scope("read"), write: scope("write") }
  }

  shell(cwd: string): ShellPolicy | undefined {
    const { read, write } = this.#paths
    if (this.#preset === "yolo" && !read.deny.length && !write.deny.length) return undefined
    if (this.check({ kind: "read", path: cwd }).verdict !== "allow") {
      throw new AiError({
        code: "PERMISSION_DENIED",
        message: "Sandboxed Bash requires read access to its working directory.",
      })
    }
    // SRT's read carve-outs must never reopen a user-denied subtree.
    return {
      allowRead: allowedRoots(read),
      allowWrite: allowedRoots(write),
      denyRead: read.deny,
      denyWrite: write.deny,
    }
  }

  /** The root is authorized separately, including any one-time read grant. */
  search(path: string): SearchPolicy {
    const root = canonicalPath(normPath(this.cwd, path))
    const denies = this.#paths.read.deny
    if (denies.some((denied) => containsPath(denied, root))) return { kind: "deny" }
    const denyRead = denies.filter((denied) => containsPath(root, denied))
    return denyRead.length ? { denyRead, kind: "exclude" } : { kind: "native" }
  }

  check({ kind, path }: ResourceAccess): CheckResult {
    const name = normPath(this.cwd, path)
    const target = canonicalPath(name)
    const { allow, deny } = this.#paths[kind]
    if (deny.some((root) => containsPath(root, name) || containsPath(root, target))) {
      return { reason: `${name}: denied by ${kind} policy`, verdict: "deny" }
    }
    if (this.#preset === "yolo" || allow.some((root) => containsPath(root, target))) {
      return { verdict: "allow" }
    }
    return {
      ask: `Allow ${kind} access to ${target}?`,
      reason: `${target}: no ${kind} grant`,
      suggestions: [{ access: { kind, path: target } }],
      verdict: "ask",
    }
  }
}
