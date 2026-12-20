import type { SandboxViolationEvent } from "@anthropic-ai/sandbox-runtime"
import type { Logger } from "@zaly/shared/logger"

import { describe, expect, test, vi } from "vitest"
import { filterSandboxViolations } from "../src/utils/sandbox.ts"

const versionProbe = "bash(40041) deny(1) sysctl-read kern.iossupportversion"
const spaceProbe = "mise(40042) deny(1) system-info vfs.disk-space"
const fileDenied = "git(40048) deny(1) file-write-data /project/.git/config"
const networkDenied = "git(40048) deny(1) network-outbound 192.0.2.1:443"
const policy = { allowWrite: ["/project"], denyWrite: ["/project/.git"] }
const events = (...lines: string[]): SandboxViolationEvent[] =>
  lines.map((line) => ({ line, timestamp: new Date(0) }))

describe("sandbox violation reporting", () => {
  test("successful macOS commands suppress only the two metadata probes and log diagnostics", () => {
    const debug = vi.fn()
    const input = events(versionProbe, spaceProbe, fileDenied, networkDenied, versionProbe)
    const before = [...input]
    const filtered = filterSandboxViolations(input, {
      logger: { debug } as unknown as Logger,
      platform: "darwin",
      policy,
      successful: true,
    })
    expect(filtered).toEqual(input.slice(2, 4))
    expect(input).toEqual(before)
    expect(debug).toHaveBeenCalledTimes(2)
    expect(debug).toHaveBeenCalledWith(expect.any(String), versionProbe)
    expect(debug).toHaveBeenCalledWith(expect.any(String), spaceProbe)
  })

  test("failed, cancelled, or killed commands retain their metadata probes", () => {
    const debug = vi.fn()
    const input = events(versionProbe, spaceProbe, fileDenied)
    expect(
      filterSandboxViolations(input, {
        logger: { debug } as unknown as Logger,
        platform: "darwin",
        policy,
        successful: false,
      })
    ).toEqual(input)
    expect(debug).not.toHaveBeenCalled()
  })

  test.each(["linux", "win32"] as const)("does not apply macOS suppression on %s", (platform) => {
    const input = events(versionProbe, spaceProbe)
    expect(filterSandboxViolations(input, { platform, policy, successful: true })).toEqual(input)
  })

  test.each([
    "Sandbox: cp(40043) deny(1) sysctl-read kern.iossupportversion",
    "mv(40046) deny(1) system-info vfs.disk-space   ",
  ])("recognizes the metadata operation in %s", (line) => {
    expect(
      filterSandboxViolations(events(line), { platform: "darwin", policy, successful: true })
    ).toEqual([])
  })

  test.each([
    "bash(40041) deny(1) sysctl-write kern.iossupportversion",
    "bash(40041) deny(1) sysctl-read kern.iossupportversion.extra",
    "bash(40041) deny(1) system-info vfs.disk-space.extra",
    "bash(40041) deny(1) sysctl-read kern.hv_vmm_present",
    "bash(40041) deny(1) file-read-data /tmp/deny(1) sysctl-read kern.iossupportversion",
    "bash(40041) deny(1) file-read-data /tmp/deny(1) system-info vfs.disk-space",
    "bash(40041) deny(1) sysctl-read kern.iossupportversion\nfile-write-data /secret",
    "deny(1) sysctl-read kern.iossupportversion",
  ])("keeps unrelated or ambiguous violations: %s", (line) => {
    const input = events(line)
    expect(
      filterSandboxViolations(input, { platform: "darwin", policy, successful: true })
    ).toEqual(input)
  })

  test("preserves Linux write-policy filtering and deduplication", () => {
    const input = events(
      "deny openat /project/source.ts",
      "deny openat /project/.git/config",
      "deny openat /outside/secret",
      "deny openat /project/.git/config",
      "unknown violation"
    )
    expect(filterSandboxViolations(input, { platform: "linux", policy, successful: true })).toEqual(
      [input[1], input[2], input[4]]
    )
  })
})
