import { execFileSync } from "node:child_process"
import { existsSync } from "node:fs"
import { tmpdir } from "node:os"
import { dirname } from "node:path"
import { expect, test } from "vitest"
import { normPath } from "../../shared/src/path.ts"
import { envPaths } from "../../shared/src/paths/env.ts"
import { bunExecutable } from "./helpers/runtimes.ts"

test("tests use a temporary Zaly root before loading application modules", () => {
  const root = process.env.ZALY_ROOT
  expect(root).toBeTruthy()
  expect(dirname(root!)).toBe(tmpdir())
  expect(existsSync(root!)).toBe(true)
  const paths = envPaths()
  for (const key of ["cache", "config", "data", "log", "state", "tmp"] as const) {
    expect(paths[key]).toBe(normPath(root!, key))
  }
})

test("test setup creates a fresh root and removes it when the process exits", () => {
  const setup = new URL("setup.ts", import.meta.url).href
  const root = execFileSync(
    bunExecutable(),
    ["--eval", `await import(${JSON.stringify(setup)}); console.log(process.env.ZALY_ROOT)`],
    { encoding: "utf8" }
  ).trim()
  expect(root).not.toBe(process.env.ZALY_ROOT)
  expect(dirname(root)).toBe(tmpdir())
  expect(existsSync(root)).toBe(false)
})
