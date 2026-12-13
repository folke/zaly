import { execFile } from "node:child_process"
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { dirname, join } from "node:path"
import { fileURLToPath } from "node:url"
import { promisify } from "node:util"
import { afterEach, test } from "vitest"
import { bunExecutable } from "../../dev/test/helpers/runtimes.ts"

const exec = promisify(execFile)
const loader = new URL("../src/host/loader.ts", import.meta.url).href
const cwd = fileURLToPath(new URL("../src/", import.meta.url))
const dirs: string[] = []
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true })
})

async function run(runtime: string, files: Record<string, string>, script: string) {
  const dir = mkdtempSync(join(tmpdir(), "zaly-native-loader-"))
  dirs.push(dir)
  for (const [name, source] of Object.entries({ "package.json": '{"type":"module"}', ...files })) {
    const path = join(dir, name)
    mkdirSync(dirname(path), { recursive: true })
    writeFileSync(path, source)
  }
  await exec(
    runtime === "bun" ? bunExecutable() : runtime,
    [
      "--input-type=module",
      "-e",
      `
    import assert from 'node:assert/strict'
    import { writeFileSync } from 'node:fs'
    import { join } from 'node:path'
    const { getPluginLoader } = await import(${JSON.stringify(loader)})
    const dir = ${JSON.stringify(dir)}
    const path = join(dir, 'plugin.ts')
    ${script}
  `,
    ],
    { cwd }
  )
}

for (const runtime of ["node", "bun"]) {
  test(`${runtime}: reloads .mts entries in CommonJS packages`, async () => {
    await run(
      runtime,
      { "package.json": '{"type":"commonjs"}' },
      `
      const entry = join(dir, 'plugin.mts')
      const warn = () => assert.fail('Unexpected reload warning for .mts')
      for (const expected of [1, 2]) {
        writeFileSync(entry, 'export default (capture) => capture(' + expected + ')')
        let actual
        await (await getPluginLoader(entry, warn))(value => actual = value)
        assert.equal(actual, expected)
      }
      `
    )
  })

  test(`${runtime}: loads JavaScript entries and warns only on reload`, async () => {
    await run(
      runtime,
      {},
      `
      for (const ext of ['js', 'mjs']) {
        const entry = join(dir, 'plugin.' + ext)
        let warnings = 0
        const warn = () => warnings++
        let actual
        writeFileSync(entry, 'export default (capture) => capture(1)')
        await (await getPluginLoader(entry, warn))(value => actual = value)
        assert.equal(actual, 1)
        assert.equal(warnings, 0)
        writeFileSync(entry, 'export default (capture) => capture(2)')
        await (await getPluginLoader(entry, warn))(value => actual = value)
        assert.equal(actual, 1)
        assert.equal(warnings, 1)
      }
      `
    )
  })

  test(`${runtime}: shares host modules despite local copies, including later dynamic imports`, async () => {
    await run(
      runtime,
      {
        "plugin.ts": `
        import { signal, effect } from '@zaly/tui'
        import { Type } from 'typebox'
        import { Check } from 'typebox/value'
        export default async (capture: any) => {
          const { themeRegistry } = await import('@zaly/tui/themes')
          capture({ signal, effect, themeRegistry, Type, Check })
        }
      `,
        "node_modules/@zaly/tui/package.json": '{"type":"module","exports":"./index.js"}',
        "node_modules/@zaly/tui/index.js": "throw new Error('plugin-local tui loaded')",
        "node_modules/typebox/package.json": '{"type":"module","exports":"./index.js"}',
        "node_modules/typebox/index.js": "throw new Error('plugin-local typebox loaded')",
      },
      `
      const { signal, effect } = await import('@zaly/tui')
      const { themeRegistry } = await import('@zaly/tui/themes')
      const { Type } = await import('typebox')
      const { Check } = await import('typebox/value')
      let actual
      await (await getPluginLoader(path))(value => actual = value)
      for (const [key, expected] of Object.entries({ signal, effect, themeRegistry, Type, Check })) {
        assert.equal(actual[key], expected, key)
      }
      const source = actual.signal(0)
      const values = []
      const stop = effect(() => values.push(source.get()))
      source.set(1)
      stop()
      assert.deepEqual(values, [0, 1])
    `
    )
  })

  test(`${runtime}: reloads local dependencies and preserves host identity`, async () => {
    await run(
      runtime,
      {
        "plugin.ts": `import { signal } from '@zaly/tui'; import { value } from './helper.ts'; export default (capture: any) => capture(value, signal)`,
        "helper.ts": "export const value: number = 1",
      },
      `
      const { signal } = await import('@zaly/tui')
      let actual
      await (await getPluginLoader(path))((...values) => actual = values)
      assert.deepEqual(actual, [1, signal])
      writeFileSync(join(dir, 'helper.ts'), 'export const value: number = 2')
      await (await getPluginLoader(path))((...values) => actual = values)
      assert.deepEqual(actual, [2, signal])
    `
    )
  })

  test(`${runtime}: rejects reserved local packages and wraps invalid host subpaths`, async () => {
    await run(
      runtime,
      {
        "plugin.ts": "import '@zaly/unknown'; export default () => {}",
        "node_modules/@zaly/unknown/package.json": '{"main":"index.cjs"}',
        "node_modules/@zaly/unknown/index.cjs": "module.exports = {}",
        "subpath.ts": "import '@zaly/shared/missing-plugin-export'; export default () => {}",
      },
      `
      await assert.rejects(getPluginLoader(path), /is not available as a host module/)
      await assert.rejects(getPluginLoader(join(dir, 'subpath.ts')), error => {
        assert.match(error.message, /Could not load host module/)
        assert(error.cause instanceof Error)
        return true
      })
    `
    )
  })

  test(`${runtime}: reports evaluation errors without retrying and allows a later corrected load`, async () => {
    await run(
      runtime,
      {
        "plugin.ts":
          "globalThis.pluginAttempts = (globalThis.pluginAttempts ?? 0) + 1; throw new Error('plugin exploded'); export default () => {}",
      },
      `
      await assert.rejects(getPluginLoader(path), /plugin exploded/)
      assert.equal(globalThis.pluginAttempts, 1)
      writeFileSync(path, 'export default (capture) => capture(42)')
      let value
      await (await getPluginLoader(path))(result => value = result)
      assert.equal(value, 42)
    `
    )
  })

  test(`${runtime}: loads TypeScript that requires transformation`, async () => {
    await run(
      runtime,
      {
        "plugin.ts":
          "enum Value { Ready = 42 }; export default (capture: any) => capture(Value.Ready)",
      },
      `
      let value
      await (await getPluginLoader(path))(result => value = result)
      assert.equal(value, 42)
    `
    )
  })

  test(`${runtime}: loads raw TypeScript from node_modules through compatibility loading when needed`, async () => {
    await run(
      runtime,
      {
        "node_modules/fixture/package.json": '{"type":"module"}',
        "node_modules/fixture/plugin.ts": "export default (capture: any) => capture(42)",
      },
      `
      let value
      const entry = join(dir, 'node_modules/fixture/plugin.ts')
      await (await getPluginLoader(entry))(result => value = result)
      assert.equal(value, 42)
    `
    )
  })

  test(`${runtime}: resolves cold host subpaths without re-entering the virtual bridge`, async () => {
    await run(
      runtime,
      {
        "plugin.ts": `
        import { stripAnsi } from '@zaly/shared/ansi'
        import { text } from '@zaly/tui/widgets/text'
        export default (capture: any) => capture(stripAnsi('hello'), text)
      `,
      },
      `
      let actual
      await (await getPluginLoader(path))((...values) => actual = values)
      assert.equal(actual[0], 'hello')
      const { text } = await import('@zaly/tui/widgets/text')
      assert.equal(actual[1], text)
    `
    )
  })

  test(`${runtime}: retains ESM-style TypeScript compatibility in CommonJS packages`, async () => {
    await run(
      runtime,
      {
        "package.json": '{"type":"commonjs"}',
        "plugin.ts":
          "import { value } from './helper.ts'; export default (capture: any) => capture(value)",
        "helper.ts": "export const value: number = 42",
      },
      `
      let value
      await (await getPluginLoader(path))(result => value = result)
      assert.equal(value, 42)
    `
    )
  })
}

test("Bun's host object-module bridge preserves native exports", async () => {
  await run(
    "bun",
    { "plugin.ts": "export default () => {}" },
    `
    const { signal } = await import('@zaly/tui')
    await getPluginLoader(path)
    const projected = await import('zaly-host:@zaly/tui')
    assert.equal(projected.signal, signal)
  `
  )
})

test("Bun host hooks preserve filesystem paths for require.resolve", async () => {
  await run(
    "bun",
    { "plugin.ts": "export default () => {}" },
    `
    const { createRequire } = await import('node:module')
    const { statSync } = await import('node:fs')
    const require = createRequire(import.meta.url)
    await getPluginLoader(path)
    assert.equal(statSync(require.resolve('typebox')).isFile(), true)
    assert.equal(statSync(require.resolve('@zaly/plugin/package.json')).isFile(), true)
  `
  )
})

test("Node host hooks support CommonJS require conditions", async () => {
  await run(
    "node",
    { "plugin.ts": "export default () => {}" },
    `
    const { createRequire } = await import('node:module')
    const require = createRequire(import.meta.url)
    await getPluginLoader(path)
    assert.equal(require('@zaly/plugin/package.json').name, '@zaly/plugin')
    const shared = await import('@zaly/shared')
    assert.equal(require('@zaly/shared').normPath, shared.normPath)
  `
  )
})

test("Node native startup does not import Jiti, but reloading does", async () => {
  await run(
    "node",
    { "plugin.ts": "export default () => {}" },
    `
    const { registerHooks } = await import('node:module')
    let jiti = false
    const hooks = registerHooks({ load(url, context, nextLoad) {
      if (url.includes('/jiti/')) jiti = true
      return nextLoad(url, context)
    } })
    await getPluginLoader(path)
    assert.equal(jiti, false)
    await getPluginLoader(path)
    assert.equal(jiti, true)
    hooks.deregister()
  `
  )
})
