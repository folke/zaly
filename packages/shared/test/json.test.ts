import { mkdtempSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "pathe"
import { expect, test } from "vitest"
import { loadJsonFile, readJson } from "../src/json.ts"

test("JsonFile updates persist raw values and refresh the revived cache", async () => {
  const dir = mkdtempSync(join(tmpdir(), "zaly-json-"))
  const path = join(dir, "settings.json")
  let resolved = "first"
  try {
    const file = await loadJsonFile(path, {
      reviver: (_, value) => (value === "$VAR" ? resolved : value),
    })
    await file.update({ value: "$VAR" })
    expect(file.$).toEqual({ value: "first" })
    expect(await readJson(path)).toEqual({ value: "$VAR" })

    await file.update((previous) => {
      expect(previous).toEqual({ value: "$VAR" })
      return { ...previous, other: true }
    })
    expect(file.$).toEqual({ other: true, value: "first" })
    expect(await readJson(path)).toEqual({ other: true, value: "$VAR" })

    resolved = "second"
    await file.update(() => undefined)
    expect(file.$).toEqual({ other: true, value: "second" })
    expect(await readJson(path)).toEqual({ other: true, value: "$VAR" })
  } finally {
    rmSync(dir, { force: true, recursive: true })
  }
})
