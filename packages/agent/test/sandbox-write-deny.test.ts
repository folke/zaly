import { shellSplit } from "@zaly/shared/shell"
import { execFileSync } from "node:child_process"
import {
  chmodSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs"
import { tmpdir } from "node:os"
import { join } from "pathe"
import { afterEach, expect, test } from "vitest"

const dirs: string[] = []
const runtime = import.meta
  .resolve("@anthropic-ai/sandbox-runtime/dist/sandbox/linux-sandbox-utils.js")

function fixture() {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "zaly-srt-write-deny-")))
  dirs.push(dir)
  writeFileSync(join(dir, "existing.txt"), "protected")
  writeFileSync(join(dir, ".gitconfig"), "protected git config")
  writeFileSync(join(dir, "secret.txt"), "private")
  mkdirSync(join(dir, "existing-dir"))
  mkdirSync(join(dir, "secret-dir"))
  writeFileSync(join(dir, "secret-dir/token"), "private")
  return dir
}

async function profile(dir: string, command = "true", execute = false) {
  // SRT derives mandatory protections from process.cwd(). Isolate that cwd in
  // a child rather than changing the test runner's cwd or scanning the checkout.
  const script = `
    import { execFileSync } from 'node:child_process';
    import { readdirSync } from 'node:fs';
    import { wrapCommandWithSandboxLinux, cleanupBwrapMountPoints } from ${JSON.stringify(runtime)};
    try {
      const wrapped = await wrapCommandWithSandboxLinux({
        command: ${JSON.stringify(command)},
        needsNetworkRestriction: false,
        // Profile-only tests cover cwd-level and explicit denies, not recursive
        // discovery. Use an empty scan instead of requiring a system rg binary.
        ripgrepConfig: ${
          execute
            ? "undefined"
            : JSON.stringify({
                command: process.execPath,
                args: ["--input-type=module", "-e", "process.exit(1)", "--"],
              })
        },
        writeConfig: {
          allowOnly: [${JSON.stringify(dir)}],
          denyWithinAllow: ${JSON.stringify(
            [
              "existing.txt",
              "existing-dir",
              "missing.txt",
              "missing-parent/child",
              ".zaly",
              "opaque/protected.txt",
            ].map((path) => join(dir, path))
          )},
        },
        readConfig: { denyOnly: ${JSON.stringify(["secret.txt", "secret-dir"].map((path) => join(dir, path)))} },
      });
      const output = ${execute} ? execFileSync('/bin/sh', ['-c', wrapped], { encoding: 'utf8' }) : '';
      console.log(JSON.stringify({ wrapped, output, entries: readdirSync('.') }));
    } finally {
      cleanupBwrapMountPoints();
    }
  `
  const result = JSON.parse(
    execFileSync(process.execPath, ["--input-type=module", "-e", script], {
      cwd: dir,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
      timeout: 10_000,
    })
  ) as { wrapped: string; output: string; entries: string[] }
  const args = await shellSplit(result.wrapped)
  const mounts: [string, string][] = []
  for (const [index, arg] of args.entries()) {
    if (arg === "--ro-bind") mounts.push([args[index + 1], args[index + 2]])
  }
  return { ...result, args, mounts }
}

afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { force: true, recursive: true })
})

test.skipIf(process.platform !== "linux")(
  "missing write denies do not add mount-point stubs",
  async () => {
    const dir = fixture()
    const before = readdirSync(dir).toSorted()
    const { mounts, entries } = await profile(dir)
    const destinations = mounts.map(([, dest]) => dest)
    for (const path of [
      "missing.txt",
      "missing-parent",
      "missing-parent/child",
      ".zaly",
      ".bashrc",
      ".claude",
      ".vscode",
    ])
      expect(destinations).not.toContain(join(dir, path))
    expect(entries.toSorted()).toEqual(before)
  }
)

test.skipIf(process.platform !== "linux")(
  "existing write denies and read masks retain their mounts",
  async () => {
    const dir = fixture()
    const { mounts, args } = await profile(dir)
    for (const path of ["existing.txt", "existing-dir", ".gitconfig"])
      expect(mounts).toContainEqual([join(dir, path), join(dir, path)])
    expect(mounts).toContainEqual(["/dev/null", join(dir, "secret.txt")])
    expect(
      args.some((arg, index) => arg === "--tmpfs" && args[index + 1] === join(dir, "secret-dir"))
    ).toBe(true)
  }
)

test.skipIf(process.platform !== "linux")(
  "a later invocation protects a newly created denied file",
  async () => {
    const dir = fixture()
    const file = join(dir, "missing.txt")
    const before = await profile(dir)
    expect(before.mounts.map(([, dest]) => dest)).not.toContain(file)
    writeFileSync(file, "created between invocations")
    const after = await profile(dir)
    expect(after.mounts).toContainEqual([file, file])
  }
)

test.skipIf(process.platform !== "linux" || process.getuid?.() === 0)(
  "an inaccessible write-denied path fails closed rather than being treated as absent",
  async () => {
    const dir = fixture()
    const opaque = join(dir, "opaque")
    mkdirSync(opaque)
    writeFileSync(join(opaque, "protected.txt"), "protected")
    chmodSync(opaque, 0o000)
    try {
      await expect(profile(dir)).rejects.toThrow("EACCES")
    } finally {
      chmodSync(opaque, 0o700)
    }
  }
)

test.skipIf(process.platform !== "linux" || process.env.ZALY_TEST_SRT !== "1")(
  "sandbox commands see no stubs while existing write and read restrictions hold",
  async () => {
    const dir = fixture()
    const command = [
      "set -eu",
      "test ! -e .bashrc && test ! -e .claude && test ! -e .vscode && test ! -e .zaly",
      "test ! -e missing.txt && test ! -e missing-parent",
      "printf first > missing.txt; printf second > missing.txt",
      "mkdir missing-parent; printf child > missing-parent/child",
      "if printf changed > existing.txt; then exit 90; fi",
      "if printf changed > .gitconfig; then exit 91; fi",
      "if printf changed > existing-dir/new.txt; then exit 92; fi",
      'test -z "$(cat secret.txt)"',
      "test ! -e secret-dir/token",
      "printf sandbox-check-ok",
    ].join("\n")
    const executed = await profile(dir, command, true)
    expect(executed.output).toBe("sandbox-check-ok")
    const next = await profile(dir)
    expect(next.mounts).toContainEqual([join(dir, "missing.txt"), join(dir, "missing.txt")])
  }
)
