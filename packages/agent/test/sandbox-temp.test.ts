import type { ShellPolicy } from "../src/permissions/types.ts"

import { SandboxManager } from "@anthropic-ai/sandbox-runtime"
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "pathe"
import { afterEach, beforeEach, expect, test, vi } from "vitest"
import { Sandbox } from "../src/utils/sandbox.ts"

let dir: string
let temp: string
const wrap = vi.fn(async (command: string) => ({
  argv: ["/bin/bash", "-c", `export TMPDIR=/tmp/zaly-srt-default; ${command}`],
  env: {},
}))

beforeEach(() => {
  dir = realpathSync(mkdtempSync(join(tmpdir(), "zaly-sandbox-temp-")))
  temp = join(dir, "shared-temp")
  mkdirSync(temp)
  // Exercise Zaly's environment/lifecycle decisions without nesting a sandbox
  // or requiring SRT's system tools. Enforcement is covered by SRT integration tests.
  vi.spyOn(SandboxManager, "initialize").mockResolvedValue()
  vi.spyOn(SandboxManager, "reset").mockResolvedValue()
  vi.spyOn(SandboxManager, "cleanupAfterCommand").mockImplementation(() => {})
  wrap.mockClear()
  vi.spyOn(SandboxManager, "wrapWithSandboxArgv").mockImplementation(wrap)
})

afterEach(() => {
  vi.restoreAllMocks()
  rmSync(dir, { force: true, recursive: true })
})

async function run(command: string, rules: Partial<ShellPolicy> = {}) {
  const sandbox = new Sandbox({
    cmd: "/bin/bash",
    args: ["-c", command],
    policy: {
      allowRead: [],
      allowWrite: [temp],
      denyRead: [],
      denyWrite: [],
      readAll: true,
      ...rules,
    },
  })
  const proc = await sandbox.spawn({ cwd: dir, env: { ...process.env, TMPDIR: temp } })
  const result = await proc.result
  await sandbox.done
  expect(result.code).toBe(0)
  return result.stdout.toString()
}

const supported = process.platform === "linux" || process.platform === "darwin"

test.skipIf(!supported)("writable TMPDIR and its files survive successive Bash runs", async () => {
  expect(await run('printf kept > "$TMPDIR/kept.txt"; printf "%s" "$TMPDIR"')).toBe(temp)
  expect(readFileSync(join(temp, "kept.txt"), "utf8")).toBe("kept")
  expect(await run('cat "$TMPDIR/kept.txt"')).toBe("kept")
  expect(wrap).toHaveBeenLastCalledWith(
    expect.stringContaining(`export TMPDIR=${temp};`),
    expect.anything(),
    expect.anything(),
    undefined,
    dir,
    expect.anything()
  )
})

test.skipIf(!supported)("a restricted temp policy retains disposable command scratch", async () => {
  const scratch = await run('printf "%s" "$TMPDIR"', { allowWrite: [] })
  expect(scratch).not.toBe(temp)
  expect(scratch).toContain("zaly-shell-")
  expect(existsSync(scratch)).toBe(false)
})

test.skipIf(!supported).each(["denyRead", "denyWrite"] as const)(
  "%s of TMPDIR retains disposable command scratch",
  async (kind) => {
    const scratch = await run('printf "%s" "$TMPDIR"', { [kind]: [temp] })
    expect(scratch).not.toBe(temp)
    expect(existsSync(scratch)).toBe(false)
  }
)

test.skipIf(!supported)("a denied child does not discard the writable normal TMPDIR", async () => {
  expect(await run('printf "%s" "$TMPDIR"', { denyWrite: [join(temp, "private")] })).toBe(temp)
  expect(existsSync(temp)).toBe(true)
})
