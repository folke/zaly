import type {
  SandboxManager,
  SandboxRuntimeConfig,
  SandboxViolationEvent,
} from "@anthropic-ai/sandbox-runtime"
import type { Logger } from "@zaly/shared/logger"
import type { SpawnOpts } from "@zaly/shared/process"
import type { ShellPolicy } from "../permissions/types.ts"

import { AiError } from "@zaly/ai"
import { normPath } from "@zaly/shared"
import { Spawn, which } from "@zaly/shared/process"
import { shellQuote } from "@zaly/shared/shell"
import { randomBytes } from "node:crypto"
import { mkdir, mkdtemp, realpath, rm } from "node:fs/promises"
import { homedir, tmpdir } from "node:os"
import { fileURLToPath } from "node:url"
import { dirname, join, normalize } from "pathe"
import { canonicalPath, containsPath } from "../permissions/policy.ts"
import { permissiveWritePaths } from "../permissions/presets.ts"
import { groupSandboxViolations } from "./sandbox-violations.ts"

const baseline: SandboxRuntimeConfig = {
  filesystem: { allowWrite: [], denyRead: [], denyWrite: [] },
  network: { allowedDomains: [], deniedDomains: [] },
}

type Manager = typeof SandboxManager
let ready: Promise<Manager> | undefined
let resetting: Promise<void> | undefined
let active = 0

let networkKey: string | undefined
let approval: ShellPolicy["askNetwork"]

async function acquire(policy: ShellPolicy) {
  const allow = policy.network?.allow ?? []
  const network = {
    allowAllUnixSockets: true,
    allowedDomains: allow.filter((rule) => rule !== "*").toSorted(),
    deniedDomains: (policy.network?.deny ?? []).toSorted(),
  }
  // SRT accepts `*` only as a deny. Its callback runs after both rule lists.
  const allowAll = allow.includes("*")
  const key = JSON.stringify([network, allowAll])
  const ask = allowAll || network.deniedDomains.includes("*") ? undefined : policy.askNetwork
  // SRT's proxy policy and approval callback are shared by all live wraps.
  if (active && (networkKey !== key || approval !== ask)) {
    throw new Error("A Bash sandbox with different network settings is still running")
  }
  networkKey = key
  approval = ask
  active++
  try {
    ready ??= (async () => {
      await resetting
      const { SandboxManager } = await import("@anthropic-ai/sandbox-runtime")
      await SandboxManager.initialize(
        { ...baseline, network },
        allowAll || ask
          ? async ({ host, port }) => {
              if (allowAll) return true
              const name = host.includes(":") && !host.startsWith("[") ? `[${host}]` : host
              return (await ask?.(port === undefined ? name : `${name}:${port}`)) ?? false
            }
          : undefined,
        true
      )
      return SandboxManager
    })()
    return await ready
  } catch (error) {
    active--
    if (!active) ready = undefined
    throw error
  }
}

async function release(manager: Manager) {
  if (--active !== 0) return
  ready = undefined
  const pending = manager.reset()
  resetting = pending
  try {
    await pending
  } finally {
    if (resetting === pending) resetting = undefined
  }
}

const literal = (path: string) => ({ literal: true as const, path })

type SandboxSpawnOpts<O, E> = Omit<SpawnOpts<O, E>, "bash" | "shell"> & {
  bash?: string[]
}

const settled = () => undefined

/** Report sandbox prerequisites without initializing a sandbox. */
export async function sandboxHealth(logger: Logger): Promise<void> {
  const unavailable = Sandbox.unavailable
  if (unavailable) {
    logger.warn(unavailable)
    return
  }
  const { SandboxManager } = await import("@anthropic-ai/sandbox-runtime")
  const { errors, warnings } = await SandboxManager.checkDependenciesAsync()
  if (process.platform === "darwin" && !which("/usr/bin/sandbox-exec", { update: true }))
    errors.push("`/usr/bin/sandbox-exec` not found.")
  for (const warning of warnings) logger.warn(warning)
  for (const error of errors) logger.error(error)
  if (errors.length === 0) {
    const tools = process.platform === "linux" ? "`bwrap`, `socat`, and `rg`" : "`sandbox-exec`"
    logger.success(`Sandbox dependencies found: ${tools}.`)
  }
}

/** One invocation, including its runtime lease and optional scratch directory. */
export class Sandbox {
  static get unavailable(): string | undefined {
    if (process.platform === "linux" || process.platform === "darwin") return undefined
    return process.platform === "win32"
      ? "Sandboxing is not available on Windows."
      : "Sandboxing is not available on this platform."
  }

  readonly #id = randomBytes(16).toString("base64url")
  #started = false
  #manager?: Manager
  #scratch?: string
  #temp?: string
  #paths?: ShellPolicy
  #done?: Promise<void>
  #violations: SandboxViolationEvent[] = []

  constructor(
    private readonly opts: {
      cmd: string
      args?: readonly string[]
      policy?: ShellPolicy
      logger?: Logger
    }
  ) {}

  get done(): Promise<void> {
    if (!this.#done) throw new Error("Sandbox process has not been started")
    return this.#done
  }

  get violations(): readonly SandboxViolationEvent[] {
    return this.#violations
  }

  async spawn<O = Buffer, E = Buffer>(opts: SandboxSpawnOpts<O, E> = {}): Promise<Spawn<O, E>> {
    if (this.#started) throw new Error("A Sandbox instance can only spawn one process")
    this.#started = true
    const { cmd, args, policy } = this.opts
    if (!policy) {
      const proc = new Spawn(cmd, args, opts)
      this.#done = proc.result.then(settled, settled)
      return proc
    }
    if (Sandbox.unavailable) {
      throw new AiError({
        code: "PERMISSION_DENIED",
        message: Sandbox.unavailable,
      })
    }

    try {
      opts.signal?.throwIfAborted()
      await this.#prepare(opts.env ?? process.env)
      opts.signal?.throwIfAborted()
      const { argv } = await this.#wrap(opts)
      const env = {
        ...(opts.env ?? process.env),
        // Status can read a readonly checkout without refreshing its index on disk.
        GIT_OPTIONAL_LOCKS: "0",
        TMPDIR: this.#temp,
      }
      const proc = new Spawn(argv[0]!, argv.slice(1), { ...opts, bash: undefined, env })
      const finish = () => this.#finish(proc.exitCode === 0 && !proc.killReason)
      this.#done = proc.result.then(finish, finish)
      return proc
    } catch (error) {
      await this.#close()
      throw new AiError({
        cause: error,
        code: "PERMISSION_DENIED",
        message: `Could not start Bash sandbox: ${String(error)}`,
      })
    }
  }

  async #prepare(env: NodeJS.ProcessEnv) {
    const policy = this.opts.policy!
    // SRT cannot mount missing write roots beneath otherwise read-only parents.
    await Promise.all(
      Object.values(permissiveWritePaths({ env }))
        .flat()
        .map(async (entry) => {
          const path = canonicalPath(normPath(entry))
          if (
            !policy.allowWrite.some((root) => containsPath(root, path)) ||
            [...policy.denyRead, ...policy.denyWrite].some((root) => containsPath(root, path))
          )
            return
          await mkdir(path, { recursive: true }).catch((error) => {
            this.opts.logger?.debug(`Could not prepare permitted cache directory ${path}`, error)
          })
        })
    )
    const temp = canonicalPath(normPath(permissiveWritePaths({ env }).tmp.at(-1)!))
    const tempAllowed =
      policy.allowWrite.some((root) => containsPath(root, temp)) &&
      ![...policy.denyRead, ...policy.denyWrite].some((root) => containsPath(root, temp))
    if (!tempAllowed) {
      this.#scratch = await mkdtemp(join(tmpdir(), "zaly-shell-"))
      this.#scratch = await realpath(this.#scratch)
    }
    this.#temp = this.#scratch ?? temp
    const scratch = this.#scratch ? [this.#scratch] : []
    const runtime = fileURLToPath(import.meta.resolve("@anthropic-ai/sandbox-runtime"))
    const packageRoot = normalize(dirname(dirname(await realpath(runtime))))
    const executables = await Promise.all(
      [process.execPath, which("bun"), which("node")].map(async (path) =>
        path ? await realpath(path).catch(() => undefined) : undefined
      )
    )
    const allowRead = [
      ...new Set([
        packageRoot,
        ...scratch,
        ...executables.filter((p): p is string => !!p),
        ...policy.allowRead,
      ]),
    ].filter((p) => !policy.denyRead.some((d) => containsPath(d, p)))
    this.#paths = {
      allowRead: policy.readAll ? [] : allowRead,
      allowWrite: [...policy.allowWrite, ...scratch],
      denyRead: policy.readAll
        ? policy.denyRead
        : [
            process.platform === "darwin" ? "/Users" : "/home",
            canonicalPath(homedir()),
            ...policy.denyRead,
          ],
      denyWrite: [
        ...policy.denyWrite,
        ...policy.allowWrite
          .map((root) => join(root, ".zaly"))
          .filter(
            (path) =>
              !policy.allowWrite.some((allowed) => {
                const target = canonicalPath(path)
                return containsPath(target, allowed) && containsPath(allowed, target)
              })
          ),
      ],
    }
    this.#manager = await acquire(policy)
    if (policy.networkGrants?.length) {
      this.#manager.registerCommandNetworkLists(this.#id, {
        allowedDomains: [...policy.networkGrants],
      })
    }
  }

  async #wrap({ bash, cwd, signal }: { bash?: string[]; cwd?: string; signal?: AbortSignal }) {
    const { args = [], cmd } = this.opts
    const argv = bash ? [...bash, "-c", cmd, ...args] : [cmd, ...args]
    const paths = this.#paths!
    const command = `exec -- ${await shellQuote(argv)}`
    return this.#manager!.wrapWithSandboxArgv(
      // SRT supplies its own TMPDIR; restore the directory selected by policy.
      `export TMPDIR=${await shellQuote([this.#temp!])}; ${command}`,
      "/bin/bash",
      {
        filesystem: {
          allowRead: paths.allowRead.map(literal),
          allowWrite: paths.allowWrite.map(literal),
          denyRead: paths.denyRead.map(literal),
          denyWrite: paths.denyWrite.map(literal),
        },
      },
      signal,
      cwd,
      { commandId: this.#id, commandText: cmd }
    )
  }

  async #finish(successful: boolean): Promise<void> {
    try {
      const events = this.#manager!.getSandboxViolationStore().getViolationsForCommand(this.#id)
      const violations = filterSandboxViolations(events, {
        logger: this.opts.logger,
        platform: process.platform,
        policy: this.#paths!,
        successful,
      })
      for (const event of violations) this.opts.logger?.debug("Sandbox violation", event.line)
      this.#violations = groupSandboxViolations(violations)
    } catch (error) {
      this.opts.logger?.error("Could not collect sandbox violations", error)
    } finally {
      await this.#close()
    }
  }

  async #close() {
    const manager = this.#manager
    const scratch = this.#scratch
    this.#manager = undefined
    this.#scratch = undefined
    this.#temp = undefined
    try {
      if (manager) {
        try {
          manager.unregisterCommandNetworkLists(this.#id)
          manager.cleanupAfterCommand()
        } finally {
          await release(manager)
        }
      }
    } catch (error) {
      this.opts.logger?.error("Sandbox cleanup failed", error)
    } finally {
      if (scratch) {
        await rm(scratch, { force: true, recursive: true }).catch((error: unknown) => {
          this.opts.logger?.error("Could not remove sandbox scratch directory", error)
        })
      }
    }
  }
}

/** Filter reporting noise only; this does not change the sandbox's enforced policy. */
export function filterSandboxViolations(
  events: readonly SandboxViolationEvent[],
  opts: {
    logger?: Logger
    platform: NodeJS.Platform
    policy: Pick<ShellPolicy, "allowWrite" | "denyWrite">
    successful: boolean
  }
): SandboxViolationEvent[] {
  const { allowWrite, denyWrite } = opts.policy
  const seen = new Set<string>()
  return events.filter(({ line }) => {
    if (seen.has(line)) return false
    seen.add(line)
    if (
      opts.platform === "darwin" &&
      opts.successful &&
      /^(?:Sandbox:[ \t]*)?[^\r\n()]+\(\d+\)[ \t]+deny\(\d+\)[ \t]+(?:sysctl-read[ \t]+kern\.iossupportversion|system-info[ \t]+vfs\.disk-space)[ \t]*$/.test(
        line
      )
    ) {
      opts.logger?.debug("Suppressed nonfatal macOS metadata sandbox violation", line)
      return false
    }
    if (opts.platform !== "linux") return true
    // Linux reports attempts against the startup policy, not the result
    // of the syscall under this command's mounts.
    const path = /^deny [a-z0-9_]+ (\/[^\r\n]*)$/.exec(line)?.[1]
    return (
      !path ||
      denyWrite.some((root) => containsPath(root, path)) ||
      !allowWrite.some((root) => containsPath(root, path))
    )
  })
}
