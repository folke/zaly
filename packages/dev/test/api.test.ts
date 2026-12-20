import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "pathe"
import { ts } from "ts-morph"
import { expect, test } from "vitest"
import { configFor } from "../src/api.ts"

test("API analysis resolves declarations without changing development's Bun condition", () => {
  const dir = mkdtempSync(join(tmpdir(), "zaly-dev-api-"))
  try {
    const compilerOptions = {
      customConditions: ["bun"],
      module: "nodenext",
      moduleResolution: "nodenext",
      strict: true,
    }
    writeFileSync(join(dir, "tsconfig.json"), JSON.stringify({ compilerOptions }))
    const entry = join(dir, "index.d.mts")
    writeFileSync(entry, "export type { Value } from 'dependency'\n")
    const dep = join(dir, "node_modules/dependency")
    mkdirSync(dep, { recursive: true })
    writeFileSync(
      join(dep, "package.json"),
      JSON.stringify({
        name: "dependency",
        type: "module",
        exports: { bun: "./source.ts", default: "./index.d.mts" },
      })
    )
    writeFileSync(join(dep, "source.ts"), "export type Value = string\n")
    writeFileSync(join(dep, "index.d.mts"), "export type Value = string\n")

    const config = configFor(dir, "@zaly/shared", ".", "./index.d.mts")
    const analysis = ts.parseJsonConfigFileContent(config.compiler!.overrideTsconfig, ts.sys, dir)
    expect(analysis.errors).toEqual([])
    expect(analysis.options.customConditions).toEqual([])
    expect(analysis.options.strict).toBe(true)
    expect(analysis.options.moduleResolution).toBe(ts.ModuleResolutionKind.NodeNext)
    expect(
      ts.resolveModuleName("dependency", entry, analysis.options, ts.sys).resolvedModule
        ?.resolvedFileName
    ).toBe(join(dep, "index.d.mts"))

    const development = ts.parseJsonConfigFileContent({ compilerOptions }, ts.sys, dir)
    expect(development.options.customConditions).toEqual(["bun"])
    expect(
      ts.resolveModuleName("dependency", entry, development.options, ts.sys).resolvedModule
        ?.resolvedFileName
    ).toBe(join(dep, "source.ts"))
  } finally {
    rmSync(dir, { force: true, recursive: true })
  }
})
