import { which } from "@zaly/shared/process"
import { execFileSync } from "node:child_process"
import { mkdtemp, rename, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { setTimeout as delay } from "node:timers/promises"
import { join } from "pathe"
import { expect, test } from "vitest"
import { watchGitBranch } from "../src/app/git.ts"

const testWithGit = test.skipIf(!which("git"))
const git = (cwd: string, ...args: string[]) =>
  execFileSync("git", args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim()

async function until(check: () => boolean) {
  const deadline = Date.now() + 2000
  while (!check() && Date.now() < deadline) await delay(10)
  expect(check()).toBe(true)
}

testWithGit("branch watcher follows atomic HEAD replacements and stops on abort", async () => {
  const cwd = await mkdtemp(join(tmpdir(), "zaly-git-"))
  const controller = new AbortController()
  const updates: (string | undefined)[] = []
  try {
    git(cwd, "init", "-q")
    git(cwd, "symbolic-ref", "HEAD", "refs/heads/initial")
    await watchGitBranch(cwd, (branch) => updates.push(branch), controller.signal)
    expect(updates).toEqual(["initial"])
    for (const branch of ["feature/one", "feature/two"]) {
      git(cwd, "symbolic-ref", "HEAD", `refs/heads/${branch}`)
      await until(() => updates.at(-1) === branch)
    }
    const head = join(cwd, ".git", "HEAD")
    await writeFile(`${head}.lock`, `${"a".repeat(40)}\n`)
    await rename(`${head}.lock`, head)
    await until(() => updates.at(-1) === "aaaaaaaa")
    controller.abort()
    git(cwd, "symbolic-ref", "HEAD", "refs/heads/after-abort")
    await delay(70)
    expect(updates.at(-1)).toBe("aaaaaaaa")
  } finally {
    controller.abort()
    await rm(cwd, { force: true, recursive: true })
  }
})

testWithGit("branch watcher resolves the worktree HEAD from a nested directory", async () => {
  const dir = await mkdtemp(join(tmpdir(), "zaly-git-"))
  const controller = new AbortController()
  try {
    git(dir, "init", "-q")
    git(
      dir,
      "-c",
      "user.name=Test",
      "-c",
      "user.email=test@example.com",
      "-c",
      "commit.gpgsign=false",
      "commit",
      "--allow-empty",
      "-qm",
      "init"
    )
    const cwd = join(dir, "linked")
    git(dir, "worktree", "add", "-qb", "linked-branch", cwd)
    const nested = await mkdtemp(join(cwd, "nested-"))
    const updates: (string | undefined)[] = []
    await watchGitBranch(nested, (branch) => updates.push(branch), controller.signal)
    expect(updates).toEqual(["linked-branch"])
    git(cwd, "symbolic-ref", "HEAD", "refs/heads/changed")
    await until(() => updates.at(-1) === "changed")
  } finally {
    controller.abort()
    await rm(dir, { force: true, recursive: true })
  }
})

testWithGit("branch watcher is silent outside a repository", async () => {
  const cwd = await mkdtemp(join(tmpdir(), "zaly-git-"))
  const controller = new AbortController()
  const updates: (string | undefined)[] = []
  try {
    await watchGitBranch(cwd, (branch) => updates.push(branch), controller.signal)
    expect(updates).toEqual([])
  } finally {
    controller.abort()
    await rm(cwd, { force: true, recursive: true })
  }
})
