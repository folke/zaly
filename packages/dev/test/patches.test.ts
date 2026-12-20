import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "pathe"
import { afterEach, expect, test } from "vitest"
import { checkPatches } from "../src/patches.ts"

const dirs: string[] = []

function fixture(
  patchedDependencies: Record<string, string> = {},
  packages: Record<string, [string, ...unknown[]]> = {}
) {
  const dir = mkdtempSync(join(tmpdir(), "zaly-dev-patches-"))
  dirs.push(dir)
  writeFileSync(join(dir, "package.json"), JSON.stringify({ patchedDependencies }))
  writeFileSync(join(dir, "bun.lock"), JSON.stringify({ lockfileVersion: 1, packages }))
  mkdirSync(join(dir, "patches"))
  return dir
}

function patch(dir: string, name = "fix.patch") {
  writeFileSync(join(dir, "patches", name), "fixture patch\n")
}

afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { force: true, recursive: true })
})

test("accepts an exact resolved patch target", () => {
  const dir = fixture(
    { "example@1.0.0": "patches/fix.patch" },
    { example: ["example@1.0.0", "", {}, "integrity"] }
  )
  patch(dir)
  expect(() => checkPatches(dir)).not.toThrow()
})

test("finds scoped and nested resolutions, not just hoisted package keys", () => {
  const dir = fixture(
    { "@scope/example@1.0.0": "patches/fix.patch" },
    {
      "@scope/example": ["@scope/example@2.0.0"],
      "parent/@scope/example": ["@scope/example@1.0.0"],
    }
  )
  patch(dir)
  expect(() => checkPatches(dir)).not.toThrow()
})

test("reports a patch left behind after a dependency update", () => {
  const dir = fixture(
    { "@microsoft/api-extractor@7.61.0": "patches/fix.patch" },
    { "@microsoft/api-extractor": ["@microsoft/api-extractor@7.61.1"] }
  )
  patch(dir)
  expect(() => checkPatches(dir)).toThrow("Unused patch: @microsoft/api-extractor@7.61.0")
  expect(() => checkPatches(dir)).toThrow("Resolved versions: 7.61.1")
  expect(() => checkPatches(dir)).toThrow("Update or remove patches/fix.patch")
})

test("reports all resolved versions for an unused target", () => {
  const dir = fixture(
    { "example@1.0.0": "patches/fix.patch" },
    { example: ["example@3.0.0"], "parent/example": ["example@2.0.0"] }
  )
  patch(dir)
  expect(() => checkPatches(dir)).toThrow("Resolved versions: 2.0.0, 3.0.0")
})

test("reports a removed dependency without confusing similarly named packages", () => {
  const dir = fixture(
    { "example@1.0.0": "patches/fix.patch" },
    { "example-extra": ["example-extra@1.0.0"] }
  )
  patch(dir)
  expect(() => checkPatches(dir)).toThrow("Resolved versions: none")
})

test("rejects missing patch files", () => {
  const dir = fixture({ "example@1.0.0": "patches/missing.patch" }, { example: ["example@1.0.0"] })
  expect(() => checkPatches(dir)).toThrow("Missing patch file: patches/missing.patch")
})

test("rejects a directory used as a patch file", () => {
  const dir = fixture({ "example@1.0.0": "patches" }, { example: ["example@1.0.0"] })
  expect(() => checkPatches(dir)).toThrow("Missing patch file: patches (example@1.0.0)")
})

test("aggregates errors across patch entries", () => {
  const dir = fixture({
    "first@1.0.0": "patches/first.patch",
    "second@1.0.0": "patches/second.patch",
  })
  expect(() => checkPatches(dir)).toThrow("Unused patch: first@1.0.0")
  expect(() => checkPatches(dir)).toThrow("Unused patch: second@1.0.0")
})

test("reads Bun's JSONC lockfile with comments and trailing commas", () => {
  const dir = fixture({ "example@1.0.0": "patches/fix.patch" })
  patch(dir)
  writeFileSync(
    join(dir, "bun.lock"),
    `{
      // Bun lockfiles are JSONC, not strict JSON.
      "packages": { "example": ["example@1.0.0", "", {}, "integrity"], },
    }`
  )
  expect(() => checkPatches(dir)).not.toThrow()
})

test("rejects malformed lockfiles instead of treating them as empty", () => {
  const dir = fixture({ "example@1.0.0": "patches/fix.patch" })
  patch(dir)
  writeFileSync(join(dir, "bun.lock"), "{")
  expect(() => checkPatches(dir)).toThrow("'}' expected")
})

test("does not require a lockfile when no patches are configured", () => {
  const dir = fixture()
  rmSync(join(dir, "bun.lock"))
  expect(() => checkPatches(dir)).not.toThrow()
  writeFileSync(join(dir, "package.json"), "{}")
  expect(() => checkPatches(dir)).not.toThrow()
})
