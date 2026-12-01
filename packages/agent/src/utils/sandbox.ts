import type { SandboxManager, SandboxRuntimeConfig } from "@anthropic-ai/sandbox-runtime"
import type { ShellPolicy } from "../permissions/types.ts"

import { AiError } from "@zaly/ai"
import { which } from "@zaly/shared/process"
import { shellQuote } from "@zaly/shared/shell"
import { randomBytes } from "node:crypto"
import { mkdtemp, realpath, rm } from "node:fs/promises"
import { homedir, tmpdir } from "node:os"
import { fileURLToPath } from "node:url"
import { dirname, join, normalize } from "pathe"
import { canonicalPath, containsPath } from "../permissions/policy.ts"

const baseline: SandboxRuntimeConfig = {
  filesystem: { allowWrite: [], denyRead: [], denyWrite: [] },
  network: { allowedDomains: [], deniedDomains: ["*"] },
}

type Manager = typeof SandboxManager
let ready: Promise<Manager> | undefined
let resetting: Promise<void> | undefined
let active = 0

async function acquire() {
  active++
  try {
    ready ??= (async () => {
      await resetting
      const { SandboxManager } = await import("@anthropic-ai/sandbox-runtime")
      // The Linux observation socket isn't visible through the root read mask.
      await SandboxManager.initialize(baseline, undefined, process.platform === "darwin")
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
const envKeys = [
  "AGENT",
  "CI",
  "COLORTERM",
  "HOME",
  "LANG",
  "LC_ALL",
  "LC_CTYPE",
  "LOGNAME",
  "PATH",
  "TERM",
  "TZ",
  "USER",
]

export async function sandboxShell(
  command: string,
  opts: {
    shell: string[]
    cwd: string
    policy: ShellPolicy
    signal?: AbortSignal
  }
) {
  const { cwd, policy, shell, signal } = opts
  if (process.platform !== "linux" && process.platform !== "darwin") {
    throw new AiError({
      code: "PERMISSION_DENIED",
      message: "Sandboxed Bash is available only on Linux and macOS.",
    })
  }
  const id = randomBytes(16).toString("base64url")
  let manager: Manager | undefined
  let scratch: string | undefined
  try {
    const env = Object.fromEntries(envKeys.map((key) => [key, process.env[key]]))
    const runtime = fileURLToPath(import.meta.resolve("@anthropic-ai/sandbox-runtime"))
    const packageRoot = normalize(dirname(dirname(await realpath(runtime))))
    const modulesIndex = packageRoot.indexOf("/node_modules/")
    const packageModules =
      modulesIndex === -1
        ? packageRoot
        : packageRoot.slice(0, modulesIndex + "/node_modules".length)
    scratch = await realpath(await mkdtemp(join(tmpdir(), "zaly-shell-")))
    env.TMPDIR = scratch
    const executables = await Promise.all(
      [process.execPath, which("bun"), which("node")].map(async (path) =>
        path ? await realpath(path).catch(() => undefined) : undefined
      )
    )
    const home = canonicalPath(homedir())
    const allowRead = [
      ...new Set([
        packageRoot,
        scratch,
        ...executables.filter((p): p is string => !!p),
        ...policy.allowRead,
      ]),
    ].filter((p) => !policy.denyRead.some((d) => containsPath(d, p)))
    const denyWrite = [
      ...policy.denyWrite,
      packageModules,
      ...policy.allowWrite.map((root) => join(root, ".zaly")),
    ]
    manager = await acquire()
    signal?.throwIfAborted()
    const wrapped = await manager.wrapWithSandboxArgv(
      `export TMPDIR=${await shellQuote([scratch])}; exec ${await shellQuote([...shell, "-c", command])}`,
      "/bin/bash",
      {
        filesystem: {
          allowRead: allowRead.map(literal),
          allowWrite: [...policy.allowWrite, scratch].map(literal),
          denyRead: [
            process.platform === "darwin" ? "/Users" : "/home",
            home,
            ...policy.denyRead,
          ].map(literal),
          denyWrite: denyWrite.map(literal),
        },
      },
      signal,
      cwd,
      { commandId: id, commandText: command }
    )
    const runtimeManager = manager
    const tempDir = scratch
    return {
      argv: wrapped.argv,
      async close() {
        try {
          runtimeManager.cleanupAfterCommand()
        } finally {
          try {
            await release(runtimeManager)
          } finally {
            await rm(tempDir, { force: true, recursive: true })
          }
        }
      },
      env,
      observed: () => runtimeManager.annotateStderrWithSandboxFailures(id, "").trim(),
    }
  } catch (error) {
    if (manager) await release(manager)
    if (scratch) await rm(scratch, { force: true, recursive: true })
    throw new AiError({
      cause: error,
      code: "PERMISSION_DENIED",
      message: `Could not start Bash sandbox: ${String(error)}`,
    })
  }
}
