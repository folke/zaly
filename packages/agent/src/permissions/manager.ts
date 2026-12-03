import type { Tool } from "@zaly/ai"
import type { RequestPermissionTool } from "../tools/request-permission.ts"
import type { PermissionPresetName } from "./presets.ts"
import type {
  CheckResult,
  FileAccess,
  FilePolicy,
  PathRules,
  PermissionOptions,
  ResourceAccess,
  SearchPolicy,
  ShellPolicy,
} from "./types.ts"

import { AiError } from "@zaly/ai"
import { gitRoot, normPath } from "@zaly/shared"
import { statSync } from "node:fs"
import { dirname } from "pathe"
import { matchesHost } from "./hosts.ts"
import { canonicalPath, containsPath, validatePermissionPaths } from "./policy.ts"
import {
  gitWritePaths,
  permissionPresets,
  protectedReadPaths,
  protectedWritePaths,
} from "./presets.ts"

type ResolvedPolicy = Record<FileAccess, { allow: string[]; deny: string[] }> & { readAll: boolean }

function allowedRoots({ allow, deny }: ResolvedPolicy[FileAccess]): string[] {
  return allow.filter((path) => !deny.some((root) => containsPath(root, path)))
}

export class PermissionManager {
  readonly cwd: string
  readonly #preset: PermissionPresetName
  readonly #config: PermissionOptions
  /** Active project directory, used for preset grants and project protections. */
  readonly root: string
  #paths: ResolvedPolicy
  #tool?: RequestPermissionTool

  constructor(opts: PermissionOptions = {}) {
    const { cwd, projectConfigDir, root, ...config } = opts
    validatePermissionPaths(config)
    this.cwd = canonicalPath(normPath(cwd))
    this.#preset = opts.preset ?? "readonly"
    this.#config = config
    this.root = root ? canonicalPath(normPath(this.cwd, root)) : (gitRoot(this.cwd) ?? this.cwd)
    this.#paths = this.#resolve(projectConfigDir)
  }

  get unrestricted(): boolean {
    return this.#preset === "yolo"
  }

  async tool(): Promise<Tool | undefined> {
    if (this.unrestricted) return
    if (!this.#tool) {
      const { requestPermissionTool } = await import("../tools/request-permission.ts")
      this.#tool = requestPermissionTool
    }
    return this.#tool
  }

  #resolve(projectConfigDir?: string): ResolvedPolicy {
    const defaults: FilePolicy = permissionPresets[this.#preset].rules
    const resolve = (paths: readonly string[], deny: boolean) => [
      ...new Set(
        paths.flatMap((p) => {
          const absolute = p.startsWith("/") || p.startsWith("~") || /^[A-Za-z]:[\\/]/.test(p)
          const name = absolute ? normPath(p) : normPath(this.root, p)
          const target = canonicalPath(name)
          return deny ? [name, target] : [target]
        })
      ),
    ]
    const grants = (kind: FileAccess) => [
      ...(defaults[kind]?.allow ?? []),
      ...(this.#config[kind]?.allow ?? []),
    ]
    const readAllow = grants("read")
    const scope = (kind: FileAccess, allow: readonly string[]) => ({
      allow: resolve(allow, false),
      deny: resolve(
        [
          ...(this.#config[kind]?.deny ?? []),
          ...(kind === "read" && !this.unrestricted ? protectedReadPaths() : []),
        ],
        true
      ),
    })
    // Yolo still uses a sandbox when explicit denies need enforcement.
    const write = scope(
      "write",
      grants("write").map((path) => (path === "*" ? "/" : path))
    )
    if (!this.unrestricted) {
      write.deny = [
        ...new Set([
          ...write.deny,
          ...protectedWritePaths(this.root),
          ...(projectConfigDir ? resolve([projectConfigDir], true) : []),
        ]),
      ]
    }
    return {
      read: scope(
        "read",
        readAllow.filter((path) => path !== "*")
      ),
      readAll: readAllow.includes("*"),
      write,
    }
  }

  shell(cwd: string, grants: readonly ResourceAccess[] = []): ShellPolicy | undefined {
    const { read, readAll, write } = this.#paths
    if (this.#preset === "yolo" && !read.deny.length && !write.deny.length && !this.#config.network)
      return undefined
    if (this.check({ kind: "read", path: cwd }, grants).verdict !== "allow") {
      throw new AiError({
        code: "PERMISSION_DENIED",
        message: "Sandboxed Bash requires read access to its working directory.",
      })
    }
    // SRT's read carve-outs must never reopen a user-denied subtree.
    const allow = (kind: FileAccess) =>
      allowedRoots({
        allow: [
          ...this.#paths[kind].allow,
          ...grants.filter((g) => g.kind === kind).map((g) => g.path),
        ],
        deny: this.#paths[kind].deny,
      })
    const allowWrite = allow("write")
    const denyWrite = [...write.deny]
    const { allow: git, deny: gitDenies } = gitWritePaths(this.root)
    if (
      git &&
      allowWrite.some((root) => containsPath(root, this.root)) &&
      !denyWrite.some((root) => containsPath(root, git)) &&
      !read.deny.some((root) => containsPath(root, git))
    ) {
      // Make .git an explicit write root so SRT doesn't pin it read-only.
      if (!allowWrite.includes(git)) allowWrite.push(git)
      denyWrite.push(...gitDenies)
    }
    return {
      allowRead: readAll ? [] : allow("read"),
      allowWrite,
      denyRead: read.deny,
      denyWrite: [...new Set(denyWrite)],
      network: this.#network,
      networkGrants: grants.filter((grant) => grant.kind === "network").map((grant) => grant.path),
      readAll,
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

  get #network(): PathRules {
    const preset: PathRules | undefined = (
      permissionPresets[this.#preset].rules as PermissionOptions
    ).network
    return {
      allow: [...new Set([...(preset?.allow ?? []), ...(this.#config.network?.allow ?? [])])],
      deny: this.#config.network?.deny,
    }
  }

  check({ kind, path }: ResourceAccess, grants: readonly ResourceAccess[] = []): CheckResult {
    if (kind === "network") {
      const rules = this.#network
      if (rules.deny?.some((rule) => matchesHost(path, rule))) {
        return { reason: `${path}: denied by ${kind} policy`, verdict: "deny" }
      }
      if (
        rules.allow?.some((rule) => matchesHost(path, rule)) ||
        grants.some((grant) => grant.kind === "network" && matchesHost(path, grant.path))
      ) {
        return { verdict: "allow" }
      }
      return {
        ask: `Allow connecting to ${path}?`,
        reason: `${path}: no ${kind} grant`,
        suggestions: [{ access: { kind, path } }],
        target: path,
        verdict: "ask",
      }
    }
    const name = normPath(this.cwd, path)
    const target = canonicalPath(name)
    const { allow, deny } = this.#paths[kind]
    if (deny.some((root) => containsPath(root, name) || containsPath(root, target))) {
      return { reason: `${name}: denied by ${kind} policy`, verdict: "deny" }
    }
    if (
      this.unrestricted ||
      (kind === "read" && this.#paths.readAll) ||
      allow.some((root) => containsPath(root, target)) ||
      grants.some((g) => g.kind === kind && containsPath(g.path, target))
    ) {
      return { verdict: "allow" }
    }
    const directory = statSync(target, { throwIfNoEntry: false })?.isDirectory()
      ? target
      : dirname(target)
    const git = containsPath(this.root, target) ? undefined : gitRoot(directory)
    const suggestions = [...new Set(git ? [directory, git] : [directory])]
      .filter((root) => dirname(root) !== root)
      .map((root) => ({ access: { kind, path: root } }))
    return {
      ask: `Allow ${kind} access to ${target}?`,
      reason: `${target}: no ${kind} grant`,
      suggestions,
      target,
      verdict: "ask",
    }
  }
}
