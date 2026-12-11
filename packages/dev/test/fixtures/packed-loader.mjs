import { loadPlugin } from "@zaly/plugin/host"
import { WidgetCollection } from "@zaly/plugin/widgets"
import { Logger } from "@zaly/shared/logger"
import { effect, signal } from "@zaly/tui"
import { themeRegistry } from "@zaly/tui/themes"
import assert from "node:assert/strict"
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { createRequire } from "node:module"
import { tmpdir } from "node:os"
import { join } from "node:path"

const require = createRequire(import.meta.resolve("@zaly/plugin"))
const { Type } = require("typebox")
const { Check } = require("typebox/value")

const dir = mkdtempSync(join(tmpdir(), "zaly-packed-loader-"))
const host = { logger: new Logger(), widgets: new WidgetCollection() }
const path = join(dir, "plugin.ts")
try {
  writeFileSync(join(dir, "package.json"), '{"type":"module"}')
  for (const name of ["@zaly/tui", "typebox"]) {
    const local = join(dir, "node_modules", name)
    mkdirSync(local, { recursive: true })
    writeFileSync(join(local, "package.json"), '{"type":"module","exports":"./index.js"}')
    writeFileSync(join(local, "index.js"), "throw new Error('plugin-local package loaded')")
  }
  globalThis.__zalyLoaderDisposed = 0
  for (const version of [1, 2]) {
    writeFileSync(join(dir, "helper.ts"), `export const value: number = ${version}`)
    writeFileSync(
      path,
      `
      import { signal, effect } from '@zaly/tui'
      import { Type } from 'typebox'
      import { Check } from 'typebox/value'
      import { value } from './helper.ts'
      export default async (api: any) => {
        const { themeRegistry } = await import('@zaly/tui/themes')
        globalThis.__zalyLoaderCapture = { version: ${version}, value, signal, effect, themeRegistry, Type, Check }
        api.ui.registerWidget({ type: 'footer', kind: 'loader', render: () => 'loaded' })
        api.onDispose(() => { globalThis.__zalyLoaderDisposed++ })
      }
    `
    )
    const result = await loadPlugin(path, host)
    if (!result.ok) throw result.error
    try {
      const actual = globalThis.__zalyLoaderCapture
      assert.equal(actual.version, version)
      assert.equal(actual.value, version, "Local helper did not reload")
      for (const [name, expected] of Object.entries({
        signal,
        effect,
        themeRegistry,
        Type,
        Check,
      })) {
        assert.equal(actual[name], expected, `Separate host instance: ${name}`)
      }
      assert(host.widgets.get("footer", { kind: "loader" }))
      const source = actual.signal(0)
      const values = []
      const stop = effect(() => values.push(source.get()))
      source.set(1)
      stop()
      assert.deepEqual(values, [0, 1])
    } finally {
      await result.plugin.dispose()
    }
    assert.deepEqual(host.widgets.list("footer"), [])
    assert.equal(globalThis.__zalyLoaderDisposed, version)
  }

  const failurePath = join(dir, "failure.ts")
  writeFileSync(
    failurePath,
    "globalThis.__zalyLoaderAttempts = (globalThis.__zalyLoaderAttempts ?? 0) + 1; throw new Error('plugin exploded'); export default () => {}"
  )
  const failure = await loadPlugin(failurePath, host)
  assert.equal(failure.ok, false)
  assert.match(failure.error.message, /plugin exploded/)
  assert.equal(globalThis.__zalyLoaderAttempts, 1)
  writeFileSync(failurePath, "export default () => {}")
  const recovered = await loadPlugin(failurePath, host)
  if (!recovered.ok) throw recovered.error
  await recovered.plugin.dispose()

  const enumPath = join(dir, "enum.ts")
  writeFileSync(
    enumPath,
    "enum Value { Ready = 42 }; export default () => { globalThis.__zalyLoaderEnum = Value.Ready }"
  )
  const transformed = await loadPlugin(enumPath, host)
  if (!transformed.ok) throw transformed.error
  assert.equal(globalThis.__zalyLoaderEnum, 42)
  await transformed.plugin.dispose()
  console.log("packed plugin native loading, host identity, compatibility, and reload passed")
} finally {
  delete globalThis.__zalyLoaderCapture
  delete globalThis.__zalyLoaderDisposed
  delete globalThis.__zalyLoaderAttempts
  delete globalThis.__zalyLoaderEnum
  rmSync(dir, { recursive: true, force: true })
}
