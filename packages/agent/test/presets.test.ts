import type { PermissionOptions } from "../src/permissions/index.ts"

import { describe, expect, test } from "vitest"
import { isSensitiveFile } from "../src/permissions/handlers/files.ts"
import { PermissionManager } from "../src/permissions/manager.ts"
import { permissionPresets } from "../src/permissions/presets.ts"

const cwd = "/home/folke/projects/zaly"

function manager(preset: keyof typeof permissionPresets, overrides?: Partial<PermissionOptions>) {
  return new PermissionManager({ cwd, preset, ...overrides })
}

test.each([
  ["strict", "ask", "ask", "ask"],
  ["readonly", "allow", "ask", "ask"],
  ["permissive", "allow", "allow", "ask"],
  ["yolo", "allow", "allow", "allow"],
] as const)("%s file policy", (preset, read, write, sensitive) => {
  const m = manager(preset)
  expect(m.check({ kind: "read", path: `${cwd}/src/index.ts` }).verdict).toBe(read)
  expect(m.check({ kind: "write", path: `${cwd}/src/index.ts` }).verdict).toBe(write)
  expect(m.check({ kind: "read", path: `${cwd}/.env` }).verdict).toBe(sensitive)
  expect(m.check({ kind: "write", path: `${cwd}/.env` }).verdict).toBe(sensitive)
})

test("explicit file rules override preset defaults", () => {
  const m = manager("yolo", { rules: { deny: ["read(.env)"] } })
  expect(m.check({ kind: "read", path: `${cwd}/.env` }).verdict).toBe("deny")
})

describe("sensitive file policy", () => {
  const paths = [".env", ".ssh/config", ".git/config", ".npmrc", "secrets/token"]
  test.each(["strict", "readonly", "permissive", "yolo"] as const)(
    "%s applies to sensitive files inside and outside workspaces",
    (preset) => {
      const m = manager(preset)
      for (const scope of ["read", "write"] as const) {
        for (const path of paths) {
          for (const base of [cwd, "/outside"]) {
            expect(m.check({ kind: scope, path: `${base}/${path}` }).verdict).toBe(
              preset === "yolo" ? "allow" : "ask"
            )
          }
        }
      }
    }
  )

  test.each(["strict", "readonly", "permissive", "yolo"] as const)(
    "%s honors explicit allow, ask, and deny rules",
    (preset) => {
      for (const scope of ["read", "write"] as const) {
        for (const policy of ["allow", "ask", "deny"] as const) {
          const m = manager(preset, { rules: [{ scope, pattern: "/.env", policy }] })
          expect(m.check({ kind: scope, path: `${cwd}/.env` }).verdict).toBe(policy)
        }
      }
    }
  )

  test("sensitive prompts explain the operation and suggest only the absolute file", () => {
    const m = manager("permissive")
    for (const scope of ["read", "write"] as const) {
      const result = m.check({ kind: scope, path: "/outside/.ssh/config" })
      if (result.verdict !== "ask") throw new Error("Expected confirmation")
      expect(result.ask).toContain(scope === "read" ? "reading" : "writing")
      expect(result.ask).toContain("potentially sensitive file")
      expect(result.suggestions).toEqual([
        { kind: "rule", scope, pattern: "//outside/.ssh/config" },
      ])
      const suggestion = result.suggestions?.[0]
      if (suggestion?.kind !== "rule") throw new Error("Expected a file rule")
      m.addRule({ scope, pattern: suggestion.pattern, policy: "allow" })
      expect(m.check({ kind: scope, path: "/outside/.ssh/config" }).verdict).toBe("allow")
      expect(m.check({ kind: scope, path: "/outside/.ssh/id_rsa" }).verdict).toBe("ask")
    }
  })

  test("workspace trust does not authorize sensitive files", () => {
    const m = new PermissionManager({ cwd, workspaces: ["/outside"] })
    expect(m.check({ kind: "read", path: "/outside/.env" }).verdict).toBe("ask")
    expect(m.check({ kind: "write", path: "/outside/.env" }).verdict).toBe("ask")
  })
})

describe("permissionPresets metadata", () => {
  test("each preset has a non-empty description", () => {
    for (const name of ["strict", "readonly", "permissive", "yolo"] as const) {
      expect(permissionPresets[name].description.length).toBeGreaterThan(0)
    }
  })

  test("strict has only deny + ask; yolo has only allow", () => {
    const strictRules: Record<string, unknown> = permissionPresets.strict.rules
    const yoloRules: Record<string, unknown> = permissionPresets.yolo.rules
    expect(strictRules.allow).toBeUndefined()
    expect(yoloRules.deny).toBeUndefined()
    expect(yoloRules.ask).toBeUndefined()
  })
})

// ── files/utils.ts ─────────────────────────────────────────────────────────

describe("isSensitiveFile", () => {
  test.each([
    [".env", true],
    [".env.local", true],
    [".env.production", true],
    ["foo/.env.local", true],
    [".ssh/id_rsa", true],
    [".aws/credentials", true],
    [".netrc", true],
    [".git/config", true],
    ["src/index.ts", false],
    ["package.json", false],
    [".gitignore", false],
    [".git/hooks/pre-commit", false],
  ])("%s → %s", (path, expected) => {
    expect(isSensitiveFile(path)).toBe(expected)
  })
})
