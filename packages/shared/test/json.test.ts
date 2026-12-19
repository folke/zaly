import { mkdtempSync, readFileSync, rmSync } from "node:fs"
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

test("JsonFile writes the configured schema on replacement and update", async () => {
  const dir = mkdtempSync(join(tmpdir(), "zaly-json-"))
  const path = join(dir, "settings.json")
  const schema = "https://zaly.dev/schemas/config.schema.json"
  try {
    const file = await loadJsonFile(path, { schema })
    const input = { value: 1, $schema: "old" }
    await file.update(input)
    expect(input.$schema).toBe("old")
    expect(await readJson(path)).toEqual({ $schema: schema, value: 1 })
    expect(Object.keys((await readJson(path))!)).toEqual(["$schema", "value"])
    await file.update(() => ({ value: 2 }))
    expect(await readJson(path)).toEqual({ $schema: schema, value: 2 })
    expect(Object.keys((await readJson(path))!)).toEqual(["$schema", "value"])
  } finally {
    rmSync(dir, { force: true, recursive: true })
  }
})

test("JsonFile sorts every object's keys, keeps schemas first, and preserves arrays", async () => {
  const dir = mkdtempSync(join(tmpdir(), "zaly-json-"))
  const path = join(dir, "settings.json")
  const input = {
    z: { nestedOnly: true, a: 1 },
    a: [{ z: 2, a: 1 }, { b: 3 }],
    "!beforeSchema": { z: 1, $schema: "nested", a: 2 },
  }
  try {
    const file = await loadJsonFile(path, { schema: "schema" })
    await file.update(input)
    const saved = JSON.parse(readFileSync(path, "utf8"))
    expect(Object.keys(saved)).toEqual(["$schema", "!beforeSchema", "a", "z"])
    expect(Object.keys(saved.z)).toEqual(["a", "nestedOnly"])
    expect(Object.keys(saved["!beforeSchema"])).toEqual(["$schema", "a", "z"])
    expect(Object.keys(saved.a[0])).toEqual(["a", "z"])
    expect(saved).toEqual({ $schema: "schema", ...input })
    expect(Object.keys(input)).toEqual(["z", "a", "!beforeSchema"])
    expect(Object.keys(input.z)).toEqual(["nestedOnly", "a"])
  } finally {
    rmSync(dir, { force: true, recursive: true })
  }
})
