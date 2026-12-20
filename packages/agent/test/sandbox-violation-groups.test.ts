import type { SandboxViolationEvent } from "@anthropic-ai/sandbox-runtime"

import { expect, test } from "vitest"
import { groupSandboxViolations } from "../src/utils/sandbox-violations.ts"

const events = (lines: string[]): SandboxViolationEvent[] =>
  lines.map((line) => ({ line, timestamp: new Date(0) }))
const lines = (input: string[]) => groupSandboxViolations(events(input)).map((event) => event.line)

test("groups at least three distinct filenames by operation and directory", () => {
  expect(
    lines([
      "deny openat /home/test/.bun/install/cache/@t@/one.pile",
      "deny unlink /home/test/.bun/install/cache/@t@/old.pile",
      "deny openat /home/test/.bun/install/cache/@t@/two.pile",
      "deny openat /home/test/.bun/install/cache/@t@/three.pile",
      "deny unlink /home/test/.bun/install/cache/@t@/other.pile",
      "deny unlink /home/test/.bun/install/cache/@t@/last.pile",
    ])
  ).toEqual([
    "deny openat /home/test/.bun/install/cache/@t@/ — 3 files",
    "deny unlink /home/test/.bun/install/cache/@t@/ — 3 files",
  ])
})

test("keeps small groups intact and removes exact duplicates", () => {
  expect(lines(["deny openat /cache/a", "deny openat /cache/b", "deny openat /cache/a"])).toEqual([
    "deny openat /cache/a",
    "deny openat /cache/b",
  ])
})

test("keeps directories and operations separate", () => {
  const input = [
    "deny openat /a/one",
    "deny openat /a/two",
    "deny openat /b/three",
    "deny unlink /a/three",
  ]
  expect(lines(input)).toEqual(input)
})

test("handles spaces in directories and filenames", () => {
  expect(
    lines([
      "deny mkdir /a path/one file",
      "deny mkdir /a path/two file",
      "deny mkdir /a path/three file",
    ])
  ).toEqual(["deny mkdir /a path/ — 3 files"])
})

test("groups macOS filesystem violations across process IDs", () => {
  expect(
    lines([
      "Sandbox: bash(101) deny(1) file-write-create /cache/a",
      "cp(102) deny(1) file-write-create /cache/b",
      "Sandbox: mv(103) deny(1) file-write-create /cache/c",
    ])
  ).toEqual(["deny file-write-create /cache/ — 3 files"])
})

test("multiple macOS processes accessing the same file do not meet the threshold", () => {
  const input = [
    "Sandbox: bash(101) deny(1) file-write-create /cache/a",
    "Sandbox: cp(102) deny(1) file-write-create /cache/a",
    "Sandbox: mv(103) deny(1) file-write-create /cache/a",
  ]
  expect(lines(input)).toEqual(input)
})

test("unrecognized, network, metadata, and relative-path lines are unchanged", () => {
  const input = [
    "Sandbox: bash(101) deny(1) sysctl-read kern.iossupportversion",
    "deny connect /cache/socket-a",
    "deny connect /cache/socket-b",
    "deny connect /cache/socket-c",
    "deny openat relative/a",
    "deny openat relative/b",
    "deny openat relative/c",
    "unknown /cache/a",
    "unknown /cache/b",
    "unknown /cache/c",
  ]
  expect(lines(input)).toEqual(input)
})

test("does not add an extra slash for root directory groups", () => {
  expect(lines(["deny unlink /a", "deny unlink /b", "deny unlink /c"])).toEqual([
    "deny unlink / — 3 files",
  ])
})

test("does not mutate the source events and retains event metadata", () => {
  const input = events(["deny openat /cache/a", "deny openat /cache/b", "deny openat /cache/c"])
  const before = structuredClone(input)
  const result = groupSandboxViolations(input)
  expect(input).toEqual(before)
  expect(result).toHaveLength(1)
  expect(result[0].timestamp).toBe(input[0].timestamp)
})
