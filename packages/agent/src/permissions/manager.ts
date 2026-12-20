import type { Tool } from "@zaly/ai"
import type { RequestPermissionTool } from "../tools/request-permission.ts"
import type { PermissionPresetName } from "./presets.ts"
import type {
  CheckResult,
  FileAccess,
  FilePolicy,
  PathRules,
  PermissionOptions,
  PermissionScope,
  ToolPermissions,
  ResourceAccess,
  SearchPolicy,
  ShellPolicy,
} from "./types.ts"

import { AiError } from "@zaly/ai"
import { gitRoot, normPath } from "@zaly/shared"
import { globber } from "@zaly/shared/glob"
import { statSync } from "node:fs"
import { dirname, join } from "pathe"
import { fetchDestination, matchesHost, validNetworkDestination } from "./hosts.ts"
import { canonicalPath, containsPath, validatePermissionPaths } from "./policy.ts"
import {
  gitWritePaths,
  permissionPresets,
  protectedReadPaths,
  protectedWritePaths,
} from "./presets.ts"

type ResolvedPolicy = Record<FileAccess | "bash", { allow: string[]; deny: string[] }> & {
  readAll: boolean
  configWrite: string[]
  configWriteAllow: string[]
}

function allowedRoots({ allow, deny }: ResolvedPolicy[FileAccess]): string[] {
  return allow.filter((path) => !deny.some((root) => containsPath(root, path)))
}

export class PermissionManager {
  readonly cwd: string
  readonly #preset: PermissionPresetName
  readonly #config: PermissionOptions
  /** Active project directory, used for preset grants and project protections. */
  readonly root: string
  readonly #allow?: PermissionOptions["allow"]
  #paths: ResolvedPolicy
  #mcpAllow: ReturnType<typeof globber>
  #mcpDeny: ReturnType<typeof globber>
  #tool?: RequestPermissionTool

  constructor(opts: PermissionOptions = {}) {
    const { allow, cwd, projectConfigDir, root, ...config } = opts
    validatePermissionPaths(config)
    this.#allow = allow
    this.cwd = canonicalPath(normPath(cwd))
    this.#preset = opts.preset ?? "readonly"
    this.#config = config
    const presetRules: PermissionOptions = permissionPresets[this.#preset].rules
    this.#mcpAllow = globber([
      ...(presetRules.mcp?.tools?.allow ?? []),
      ...(config.mcp?.tools?.allow ?? []),
    ])
    this.#mcpDeny = globber([...(config.mcp?.tools?.deny ?? [])])
    this.root = root ? canonicalPath(normPath(this.cwd, root)) : (gitRoot(this.cwd) ?? this.cwd)
    this.#paths = this.#resolve(projectConfigDir)
  }

  async #authorize(
    access: ResourceAccess,
    r: CheckResult,
    {
      allow = this.#allow,
      desc,
      signal,
      turn = false,
    }: {
      allow?: PermissionOptions["allow"]
      desc?: string
      signal?: AbortSignal
      turn?: boolean
    } = {}
  ): Promise<void> {
    signal?.throwIfAborted()
    if (r.verdict === "allow") return
    if (r.verdict === "ask" && allow) {
      const ok = await allow({
        access,
        ask: r.ask,
        desc,
        reason: r.reason,
        signal,
        suggestions: r.suggestions,
        turn,
      })
      signal?.throwIfAborted()
      if (ok) return
    }
    throw new AiError({
      code: "PERMISSION_DENIED",
      data: {
        access,
        suggestions: r.verdict === "ask" ? r.suggestions : undefined,
        verdict: r.verdict,
      },
      message: r.reason,
      // `ask` verdicts that the user denied this turn are retryable —
      // they may add a rule later. Hard `deny` is not.
      retryable: r.verdict === "ask",
    })
  }

  scope(
    current: () => Promise<PermissionManager> = async () => this,
    allow?: PermissionOptions["allow"]
  ): PermissionScope {
    let open = true
    const grants: ResourceAccess[] = []
    return {
      close: () => {
        open = false
        grants.length = 0
      },
      permissions: this.#toolPermissions(current, allow, { grants, open: () => open }),
    }
  }

  toolPermissions(
    current: () => Promise<PermissionManager> = async () => this,
    allow?: PermissionOptions["allow"]
  ): ToolPermissions {
    return this.#toolPermissions(current, allow)
  }

  #toolPermissions(
    current: () => Promise<PermissionManager> = async () => this,
    allow?: PermissionOptions["allow"],
    turn?: { grants: ResourceAccess[]; open: () => boolean }
  ): ToolPermissions {
    const assertOpen = () => {
      if (turn && !turn.open())
        throw new AiError({
          code: "PERMISSION_DENIED",
          message: "The requesting turn has ended.",
        })
    }
    const authorize = async (
      manager: PermissionManager,
      access: ResourceAccess,
      desc?: string,
      signal?: AbortSignal
    ) => {
      const result = manager.check(access, turn?.grants)
      if (result.verdict === "ask") assertOpen()
      const requested =
        access.kind === "write" && result.verdict === "ask"
          ? { kind: "write" as const, path: result.target }
          : access
      await manager.#authorize(requested, result, { allow, desc, signal, turn: Boolean(turn) })
      if (result.verdict === "ask") {
        assertOpen()
        const latest = await current()
        assertOpen()
        signal?.throwIfAborted()
        const check = latest.check(access, turn?.grants)
        if (check.verdict === "deny") await latest.#authorize(access, check)
        if (check.verdict === "ask" && check.target !== result.target)
          throw new AiError({
            code: "PERMISSION_DENIED",
            message: "The requested path changed while awaiting approval.",
          })
        turn?.grants.push(
          access.kind === "mcp" ? access : { kind: access.kind, path: result.target }
        )
      } else if (turn && !turn.open()) {
        // Background work may use current policy, never expired turn grants.
        const latest = await current()
        const check = latest.check(access)
        if (check.verdict === "ask") assertOpen()
        await latest.#authorize(access, check, { signal })
      }
    }
    const requireAccess = async (access: ResourceAccess) => authorize(await current(), access)
    const request: ToolPermissions["request"] = async (access, desc) => {
      const manager = await current()
      assertOpen()
      if (access.kind !== "bash" && (!turn || manager.unrestricted)) {
        throw new AiError({
          code: "PERMISSION_DENIED",
          message: "Permission requests require an active restricted agent turn.",
        })
      }
      if (access.kind === "network" && !validNetworkDestination(access.path)) {
        throw new AiError({
          code: "INVALID_INPUT",
          message:
            "Network permission requests require a concrete host:port, without a URL or wildcard.",
        })
      }
      await authorize(manager, access, turn ? desc : undefined)
    }
    return {
      fetch: (url) => requireAccess({ kind: "network", path: fetchDestination(url) }),
      mcp: async (action, signal) =>
        authorize(await current(), { action, kind: "mcp" }, undefined, signal),
      mcpVisible: async () => {
        const manager = await current()
        return (action) => manager.check({ action, kind: "mcp" }).verdict !== "deny"
      },
      read: (path) => requireAccess({ kind: "read", path }),
      request,
      search: (path) => {
        assertOpen()
        return this.search(path)
      },
      shell: async (cwd, unavailable) => {
        const manager = await current()
        assertOpen()
        if (unavailable && manager.requiresShellSandbox) {
          await request({ kind: "bash", path: cwd }, unavailable)
          assertOpen()
          return undefined
        }
        const policy = manager.shell(cwd, turn?.grants)
        if (!policy || !(allow ?? manager.#allow)) return policy
        return {
          ...policy,
          askNetwork: async (path) => {
            try {
              await requireAccess({ kind: "network", path })
              return true
            } catch (error) {
              if (error instanceof AiError && error.code === "PERMISSION_DENIED") return false
              throw error
            }
          },
        }
      },
      write: (path) => requireAccess({ kind: "write", path }),
    }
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
    const base = projectConfigDir ? dirname(normPath(projectConfigDir)) : this.root
    const configured = (kind: FileAccess | "bash", effect: "allow" | "deny") =>
      (this.#config[kind]?.[effect] ?? []).map((path) =>
        path === "*" ? path : normPath(base, path)
      )
    const grants = (kind: FileAccess) => [
      ...(defaults[kind]?.allow ?? []),
      ...configured(kind, "allow"),
    ]
    const readAllow = grants("read")
    const scope = (kind: FileAccess | "bash", allow: readonly string[]) => ({
      allow: resolve(allow, false),
      deny: resolve(
        [
          ...configured(kind, "deny"),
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
      write.deny = [...new Set([...write.deny, ...protectedWritePaths(this.root)])]
    }
    return {
      bash: scope("bash", configured("bash", "allow")),
      configWrite: this.unrestricted
        ? []
        : resolve(
            [join(this.root, ".zaly"), ...(projectConfigDir ? [projectConfigDir] : [])],
            true
          ),
      configWriteAllow: resolve(configured("write", "allow"), false),
      read: scope(
        "read",
        readAllow.filter((path) => path !== "*")
      ),
      readAll: readAllow.includes("*"),
      write,
    }
  }

  #configWriteAllowed(root: string, grants: readonly ResourceAccess[], target = root): boolean {
    const path = canonicalPath(root)
    const same = (allowed: string) =>
      containsPath(path, allowed) && containsPath(allowed, canonicalPath(target))
    return (
      this.#paths.configWriteAllow.some(same) ||
      grants.some((grant) => grant.kind === "write" && same(grant.path))
    )
  }

  get requiresShellSandbox(): boolean {
    return (
      !this.unrestricted ||
      !!(this.#paths.read.deny.length || this.#paths.write.deny.length || this.#config.network)
    )
  }

  shell(cwd: string, grants: readonly ResourceAccess[] = []): ShellPolicy | undefined {
    const { read, readAll, write } = this.#paths
    if (!this.requiresShellSandbox) return undefined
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
          ...grants.flatMap((g) => (g.kind === kind ? [g.path] : [])),
        ],
        deny: this.#paths[kind].deny,
      })
    const allowWrite = allow("write")
    const denyWrite = [
      ...write.deny,
      ...this.#paths.configWrite.filter((root) => !this.#configWriteAllowed(root, grants)),
    ]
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
      networkGrants: grants.flatMap((grant) => (grant.kind === "network" ? [grant.path] : [])),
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

  check(access: ResourceAccess, grants: readonly ResourceAccess[] = []): CheckResult {
    if (access.kind === "mcp") {
      const { action } = access
      if (!/^[A-Za-z_$][\w$]*\.[A-Za-z_$][\w$]*$/.test(action) || this.#mcpDeny(action))
        return { reason: `${action}: denied by MCP tool policy`, verdict: "deny" }
      if (
        this.#mcpAllow(action) ||
        grants.some((grant) => grant.kind === "mcp" && grant.action === action)
      )
        return { verdict: "allow" }
      return {
        ask: `Allow MCP action ${action}?`,
        reason: `${action}: no MCP tool grant`,
        suggestions: [{ access }],
        target: action,
        verdict: "ask",
      }
    }
    const { kind, path } = access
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
    if (kind === "write") {
      const config = this.#paths.configWrite.find(
        (root) => containsPath(root, name) || containsPath(root, target)
      )
      if (config) {
        const directory = canonicalPath(config)
        if (!containsPath(directory, target))
          return {
            reason: `${name}: configuration symlink points outside ${directory}; request access to the target directly`,
            verdict: "deny",
          }
        if (this.#configWriteAllowed(config, grants, target)) return { verdict: "allow" }
        return {
          ask: `Allow write access to the Zaly project configuration directory ${directory}?`,
          reason: `${directory}: project configuration requires approval`,
          suggestions: [{ access: { kind: "write", path: directory } }],
          target: directory,
          verdict: "ask",
        }
      }
    }
    if (
      (kind !== "bash" && this.unrestricted) ||
      (kind === "read" && this.#paths.readAll) ||
      allow.some((root) => containsPath(root, target)) ||
      grants.some((g) => g.kind === kind && containsPath(g.path, target))
    ) {
      return { verdict: "allow" }
    }
    if (kind === "bash") {
      return {
        ask: "Allow Bash?",
        reason: "Sandboxing is not available on Windows. Unsandboxed Bash requires approval.",
        suggestions: containsPath(this.root, target)
          ? [{ access: { kind, path: this.root } }]
          : undefined,
        target,
        verdict: "ask",
      }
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
